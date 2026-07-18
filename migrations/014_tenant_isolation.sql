-- ------------------------------------------------------------
-- 014 — Tenant isolation hardening
--  1. organization_id on community health visits/referrals
--  2. org-scoped analytics RPC overloads (the unparameterized
--     versions aggregated across every tenant)
-- Run after 013. Backend now always passes p_organization_id.
-- ------------------------------------------------------------

-- Demo request provisioning state machine: pending → in_progress → approved,
-- with failure resetting to pending (prevents double-provisioning on retry).
ALTER TABLE demo_requests DROP CONSTRAINT IF EXISTS demo_requests_status_check;
ALTER TABLE demo_requests ADD CONSTRAINT demo_requests_status_check
  CHECK (status IN ('pending', 'in_progress', 'approved', 'rejected'));

ALTER TABLE community_health_visits ADD COLUMN IF NOT EXISTS organization_id UUID;
ALTER TABLE community_health_referrals ADD COLUMN IF NOT EXISTS organization_id UUID;

CREATE INDEX IF NOT EXISTS idx_chv_organization ON community_health_visits(organization_id);
CREATE INDEX IF NOT EXISTS idx_chr_organization ON community_health_referrals(organization_id);

-- ------------------------------------------------------------
-- Org-scoped analytics functions (overloads of migration 006)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION analytics_summary(p_organization_id UUID)
RETURNS JSONB
LANGUAGE sql STABLE
AS $$
  SELECT jsonb_build_object(
    'totalCasesThisMonth', (
      SELECT COUNT(*) FROM cases
      WHERE organization_id = p_organization_id
        AND created_at >= date_trunc('month', NOW())
    ),
    'top1AccuracyThisMonth', COALESCE((
      SELECT ROUND(AVG(CASE
        WHEN c.final_diagnosis IS NOT NULL
         AND c.top_diagnosis IS NOT NULL
         AND c.final_diagnosis = c.top_diagnosis THEN 1.0 ELSE 0.0 END), 4)
      FROM cases c
      WHERE c.organization_id = p_organization_id
        AND c.created_at >= date_trunc('month', NOW())
        AND c.final_diagnosis IS NOT NULL
    ), 0),
    'avgConfidenceScore', COALESCE((
      SELECT ROUND(AVG(top_diagnosis_confidence) / 100.0, 4)
      FROM cases
      WHERE organization_id = p_organization_id
        AND top_diagnosis_confidence IS NOT NULL
    ), 0),
    'doctorOverrideRate', COALESCE((
      SELECT ROUND(AVG(CASE
        WHEN d->>'doctorDecision' IN ('rejected','modified') THEN 1.0 ELSE 0.0 END), 4)
      FROM cases c, jsonb_array_elements(c.differential) d
      WHERE c.organization_id = p_organization_id
        AND d->>'doctorDecision' <> 'pending'
    ), 0),
    'criticalAlertsToday', (
      SELECT COUNT(*) FROM alerts
      WHERE organization_id = p_organization_id
        AND severity = 'critical' AND triggered_at >= date_trunc('day', NOW())
    ),
    'pipelineAvgDurationMs', COALESCE((
      SELECT ROUND(AVG(pipeline_duration_ms))
      FROM cases
      WHERE organization_id = p_organization_id
        AND pipeline_duration_ms IS NOT NULL
    ), 0)
  );
$$;

CREATE OR REPLACE FUNCTION diagnostic_accuracy_daily(days INTEGER, p_organization_id UUID)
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
  WHERE c.organization_id = p_organization_id
    AND c.final_diagnosis IS NOT NULL
    AND c.created_at >= NOW() - (days || ' days')::interval
  GROUP BY 1
  ORDER BY 1;
$$;

CREATE OR REPLACE FUNCTION case_volume_daily(days INTEGER, p_organization_id UUID)
RETURNS TABLE (date TEXT, count BIGINT)
LANGUAGE sql STABLE
AS $$
  SELECT
    to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS date,
    COUNT(*) AS count
  FROM cases
  WHERE organization_id = p_organization_id
    AND created_at >= NOW() - (days || ' days')::interval
  GROUP BY 1
  ORDER BY 1;
$$;

CREATE OR REPLACE FUNCTION top_conditions(max_rows INTEGER, p_organization_id UUID)
RETURNS TABLE (condition TEXT, count BIGINT, percentage NUMERIC)
LANGUAGE sql STABLE
AS $$
  WITH monthly AS (
    SELECT COALESCE(final_diagnosis, top_diagnosis) AS condition
    FROM cases
    WHERE organization_id = p_organization_id
      AND created_at >= date_trunc('month', NOW())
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

CREATE OR REPLACE FUNCTION agent_disagreement_by_department(p_organization_id UUID)
RETURNS TABLE (department TEXT, disagreement_rate NUMERIC, total_cases BIGINT)
LANGUAGE sql STABLE
AS $$
  SELECT
    COALESCE(department, 'General') AS department,
    ROUND(AVG((100 - COALESCE(inter_agent_agreement, 100)) / 100.0), 4) AS disagreement_rate,
    COUNT(*) AS total_cases
  FROM cases
  WHERE organization_id = p_organization_id
    AND pipeline_status = 'complete'
  GROUP BY 1
  ORDER BY 2 DESC;
$$;

CREATE OR REPLACE FUNCTION confidence_calibration(p_organization_id UUID)
RETURNS TABLE (predicted_confidence NUMERIC, actual_accuracy NUMERIC, sample_count BIGINT)
LANGUAGE sql STABLE
AS $$
  WITH rank1 AS (
    SELECT
      (d->>'confidence')::numeric AS conf,
      CASE WHEN d->>'doctorDecision' = 'accepted' THEN 1.0 ELSE 0.0 END AS accepted
    FROM cases c, jsonb_array_elements(c.differential) d
    WHERE c.organization_id = p_organization_id
      AND (d->>'rank')::int = 1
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

-- Drop the unscoped variants so nothing can aggregate across tenants.
DROP FUNCTION IF EXISTS analytics_summary();
DROP FUNCTION IF EXISTS diagnostic_accuracy_daily(INTEGER);
DROP FUNCTION IF EXISTS case_volume_daily(INTEGER);
DROP FUNCTION IF EXISTS top_conditions(INTEGER);
DROP FUNCTION IF EXISTS agent_disagreement_by_department();
DROP FUNCTION IF EXISTS confidence_calibration();
