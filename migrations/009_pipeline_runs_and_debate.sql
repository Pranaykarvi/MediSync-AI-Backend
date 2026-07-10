-- Feature 3: Pipeline runs + debate transcript columns

CREATE TABLE IF NOT EXISTS pipeline_runs (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id             UUID NOT NULL REFERENCES cases(id),
  orchestrator_version TEXT NOT NULL,
  pipeline_mode       TEXT NOT NULL DEFAULT 'macs_dx'
    CHECK (pipeline_mode IN ('macs_dx', 'baseline_single_llm', 'baseline_majority_vote', 'baseline_cot')),
  status              TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'complete', 'error')),
  blackboard_trace    JSONB,
  started_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at        TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pipeline_runs_case ON pipeline_runs (case_id);
CREATE INDEX IF NOT EXISTS idx_pipeline_runs_status ON pipeline_runs (status);

ALTER TABLE agent_conflicts
  ADD COLUMN IF NOT EXISTS agent1_rebuttal TEXT,
  ADD COLUMN IF NOT EXISTS agent2_rebuttal TEXT,
  ADD COLUMN IF NOT EXISTS debate_transcript JSONB;

-- cases JSONB column already stores agent_conflicts array; no change needed for API path
