-- ============================================================
-- 006_functions_and_triggers.sql
-- updated_at triggers + analytics RPC functions used by the
-- backend via supabase.rpc(...).
-- Safe to re-run (CREATE OR REPLACE + DROP TRIGGER IF EXISTS).
-- ============================================================

-- ------------------------------------------------------------
-- updated_at maintenance
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS patients_updated_at ON patients;
CREATE TRIGGER patients_updated_at BEFORE UPDATE ON patients
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS cases_updated_at ON cases;
CREATE TRIGGER cases_updated_at BEFORE UPDATE ON cases
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS users_updated_at ON users;
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS diagnosis_candidates_updated_at ON diagnosis_candidates;
CREATE TRIGGER diagnosis_candidates_updated_at BEFORE UPDATE ON diagnosis_candidates
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS case_notes_updated_at ON case_notes;
CREATE TRIGGER case_notes_updated_at BEFORE UPDATE ON case_notes
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ------------------------------------------------------------
-- Analytics: summary snapshot
-- Returns a single JSONB object consumed by GET /analytics/summary
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION analytics_summary()
RETURNS JSONB
LANGUAGE sql STABLE
AS $$
  SELECT jsonb_build_object(
    'totalCasesThisMonth', (
      SELECT COUNT(*) FROM cases
      WHERE created_at >= date_trunc('month', NOW())
    ),
    'top1AccuracyThisMonth', COALESCE((
      SELECT ROUND(AVG(CASE
        WHEN c.final_diagnosis IS NOT NULL
         AND c.top_diagnosis IS NOT NULL
         AND c.final_diagnosis = c.top_diagnosis THEN 1.0 ELSE 0.0 END), 4)
      FROM cases c
      WHERE c.created_at >= date_trunc('month', NOW())
        AND c.final_diagnosis IS NOT NULL
    ), 0),
    'avgConfidenceScore', COALESCE((
      SELECT ROUND(AVG(top_diagnosis_confidence) / 100.0, 4)
      FROM cases WHERE top_diagnosis_confidence IS NOT NULL
    ), 0),
    'doctorOverrideRate', COALESCE((
      SELECT ROUND(AVG(CASE
        WHEN d->>'doctorDecision' IN ('rejected','modified') THEN 1.0 ELSE 0.0 END), 4)
      FROM cases c, jsonb_array_elements(c.differential) d
      WHERE d->>'doctorDecision' <> 'pending'
    ), 0),
    'criticalAlertsToday', (
      SELECT COUNT(*) FROM alerts
      WHERE severity = 'critical' AND triggered_at >= date_trunc('day', NOW())
    ),
    'pipelineAvgDurationMs', COALESCE((
      SELECT ROUND(AVG(pipeline_duration_ms))
      FROM cases WHERE pipeline_duration_ms IS NOT NULL
    ), 0)
  );
$$;

-- ------------------------------------------------------------
-- Analytics: daily diagnostic accuracy (last N days)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION diagnostic_accuracy_daily(days INTEGER DEFAULT 30)
RETURNS TABLE (
  date TEXT,
  top1_accuracy NUMERIC,
  top3_accuracy NUMERIC,
  case_count BIGINT
)
LANGUAGE sql STABLE
AS $$
  SELECT
    to_char(date_trunc('day', c.created_at), 'YYYY-MM-DD') AS date,
    ROUND(AVG(CASE WHEN c.final_diagnosis = c.top_diagnosis THEN 1.0 ELSE 0.0 END), 4) AS top1_accuracy,
    ROUND(AVG(CASE WHEN EXISTS (
      SELECT 1 FROM jsonb_array_elements(c.differential) d
      WHERE (d->>'rank')::int <= 3 AND d->>'diagnosisName' = c.final_diagnosis
    ) THEN 1.0 ELSE 0.0 END), 4) AS top3_accuracy,
    COUNT(*) AS case_count
  FROM cases c
  WHERE c.final_diagnosis IS NOT NULL
    AND c.created_at >= NOW() - (days || ' days')::interval
  GROUP BY 1
  ORDER BY 1;
$$;

-- ------------------------------------------------------------
-- Analytics: daily case volume (last N days)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION case_volume_daily(days INTEGER DEFAULT 30)
RETURNS TABLE (date TEXT, count BIGINT)
LANGUAGE sql STABLE
AS $$
  SELECT
    to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS date,
    COUNT(*) AS count
  FROM cases
  WHERE created_at >= NOW() - (days || ' days')::interval
  GROUP BY 1
  ORDER BY 1;
$$;

-- ------------------------------------------------------------
-- Analytics: top conditions this month
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION top_conditions(max_rows INTEGER DEFAULT 10)
RETURNS TABLE (condition TEXT, count BIGINT, percentage NUMERIC)
LANGUAGE sql STABLE
AS $$
  WITH monthly AS (
    SELECT COALESCE(final_diagnosis, top_diagnosis) AS condition
    FROM cases
    WHERE created_at >= date_trunc('month', NOW())
      AND COALESCE(final_diagnosis, top_diagnosis) IS NOT NULL
  )
  SELECT
    condition,
    COUNT(*) AS count,
    ROUND(COUNT(*) * 100.0 / GREATEST(SUM(COUNT(*)) OVER (), 1), 1) AS percentage
  FROM monthly
  GROUP BY condition
  ORDER BY count DESC
  LIMIT max_rows;
$$;

-- ------------------------------------------------------------
-- Analytics: agent disagreement by department
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION agent_disagreement_by_department()
RETURNS TABLE (department TEXT, disagreement_rate NUMERIC, total_cases BIGINT)
LANGUAGE sql STABLE
AS $$
  SELECT
    COALESCE(department, 'General') AS department,
    ROUND(AVG((100 - COALESCE(inter_agent_agreement, 100)) / 100.0), 4) AS disagreement_rate,
    COUNT(*) AS total_cases
  FROM cases
  WHERE pipeline_status = 'complete'
  GROUP BY 1
  ORDER BY 2 DESC;
$$;

-- ------------------------------------------------------------
-- Analytics: confidence calibration buckets
-- Compares predicted confidence of the rank-1 diagnosis with the
-- observed acceptance rate, bucketed by decile.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION confidence_calibration()
RETURNS TABLE (predicted_confidence NUMERIC, actual_accuracy NUMERIC, sample_count BIGINT)
LANGUAGE sql STABLE
AS $$
  WITH rank1 AS (
    SELECT
      (d->>'confidence')::numeric AS conf,
      CASE WHEN d->>'doctorDecision' = 'accepted' THEN 1.0 ELSE 0.0 END AS accepted
    FROM cases c, jsonb_array_elements(c.differential) d
    WHERE (d->>'rank')::int = 1
      AND d->>'doctorDecision' IN ('accepted','rejected','modified')
  )
  SELECT
    ROUND(FLOOR(conf * 10) / 10.0 + 0.05, 2) AS predicted_confidence,
    ROUND(AVG(accepted), 4) AS actual_accuracy,
    COUNT(*) AS sample_count
  FROM rank1
  GROUP BY 1
  ORDER BY 1;
$$;
