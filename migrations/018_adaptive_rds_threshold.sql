-- Migration 018 — adaptive per-organisation RDS debate threshold
-- Replaces the hardcoded MACS-Dx debate threshold (τ = 0.35, calibrated on the
-- DDXPlus synthetic benchmark) with a per-org threshold that self-calibrates to
-- the 90th percentile of the org's recent Reasoning Divergence Scores (RDS),
-- holding the debate rate near a configurable target (default 10%).
--
-- Schema mapping vs the feature spec (adjusted to this codebase's real schema):
--   organisations   -> organizations      (American spelling, id UUID)
--   diagnosis_cases  -> cases              (RDS is stored per case)
--   org_id           -> organization_id    (repo-wide org-scoping column)
--
-- Idempotent (guarded ALTERs, IF NOT EXISTS, CREATE OR REPLACE) per migrations/README.

-- ---------------------------------------------------------------------------
-- organizations — per-org threshold state
-- ---------------------------------------------------------------------------
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS rds_threshold
    FLOAT NOT NULL DEFAULT 0.35,
  ADD COLUMN IF NOT EXISTS rds_threshold_calibrated_at
    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rds_threshold_n_cases
    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rds_threshold_target_flag_rate
    FLOAT NOT NULL DEFAULT 0.10;

COMMENT ON COLUMN organizations.rds_threshold IS
  'RDS debate threshold per org. Default 0.35 (DDXPlus). Auto-updated to the '
  '(1 - target_flag_rate) percentile of the org RDS scores after 50 cases. '
  'Clamped to [0.20, 0.95].';

COMMENT ON COLUMN organizations.rds_threshold_calibrated_at IS
  'When rds_threshold was last recalibrated. NULL until the first calibration.';

COMMENT ON COLUMN organizations.rds_threshold_n_cases IS
  'Number of RDS-bearing cases used in the last calibration. An org is treated '
  'as calibrated (uses rds_threshold instead of the 0.35 default) once >= 50.';

COMMENT ON COLUMN organizations.rds_threshold_target_flag_rate IS
  'Target fraction of cases triggering debate. Default 0.10 (10%). Enterprise '
  'orgs can configure it (allowed range 0.01 - 0.50).';

-- ---------------------------------------------------------------------------
-- cases — per-case RDS + debate audit fields
-- (cases already carries organization_id + created_at, used for calibration.)
-- ---------------------------------------------------------------------------
ALTER TABLE cases
  ADD COLUMN IF NOT EXISTS rds_score
    FLOAT CHECK (rds_score >= 0 AND rds_score <= 1),
  ADD COLUMN IF NOT EXISTS debate_triggered
    BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS threshold_used
    FLOAT,
  ADD COLUMN IF NOT EXISTS agents_completed
    INTEGER;

COMMENT ON COLUMN cases.rds_score IS
  'Reasoning Divergence Score from the CRDL (0-1). NULL if agents failed or the '
  'run predates this feature. Used for per-org threshold calibration.';

COMMENT ON COLUMN cases.debate_triggered IS
  'TRUE when the RDS debate round fired for this case (rds_score > threshold_used).';

COMMENT ON COLUMN cases.threshold_used IS
  'The RDS threshold value active when this case ran. Stored for audit and '
  'calibration analysis.';

COMMENT ON COLUMN cases.agents_completed IS
  'Number of specialist agents that returned a valid ranking for this case.';

-- ---------------------------------------------------------------------------
-- Index for fast per-org percentile / recent-window queries
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_cases_org_rds
  ON cases (organization_id, created_at DESC)
  WHERE rds_score IS NOT NULL;

-- ---------------------------------------------------------------------------
-- View: per-org RDS stats for the admin dashboard
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW org_rds_stats AS
SELECT
  organization_id,
  COUNT(*)                                          AS total_cases,
  ROUND(AVG(rds_score)::NUMERIC, 4)                 AS mean_rds,
  ROUND(STDDEV(rds_score)::NUMERIC, 4)              AS std_rds,
  ROUND(PERCENTILE_CONT(0.9) WITHIN GROUP
        (ORDER BY rds_score)::NUMERIC, 4)           AS p90_rds,
  ROUND(AVG(CASE WHEN debate_triggered THEN 1.0
                 ELSE 0.0 END)::NUMERIC, 4)         AS debate_rate,
  MAX(created_at)                                   AS last_case_at
FROM cases
WHERE rds_score IS NOT NULL
GROUP BY organization_id;

COMMENT ON VIEW org_rds_stats IS
  'Per-org RDS aggregates (mean/std/p90, debate rate) over cases with a non-null '
  'rds_score. Backs the CRDL threshold admin card. Keyed by organization_id.';
