-- ============================================================
-- 003_clinical_tables.sql
-- Clinical tables: vitals, lab_results, agent_outputs,
-- diagnosis_candidates, risk_scores, agent_conflicts,
-- alerts, prescriptions.
--
-- NOTE on case sub-entities: the API layer reads/writes the rich
-- clinical payload (vitals, lab results, agent outputs, ranked
-- differential, notes, risk scores) as JSON arrays on the case
-- itself, so `cases` gains JSONB columns here (guarded ALTERs).
-- The normalized tables below are also created for reporting /
-- future normalization; the JSONB columns are the source of truth
-- for the running app.
-- Safe to re-run.
-- ============================================================

-- ------------------------------------------------------------
-- CASES: JSONB sub-entity columns + list-item projection fields
-- ------------------------------------------------------------
ALTER TABLE cases ADD COLUMN IF NOT EXISTS patient_name TEXT;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS patient_age INTEGER;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS patient_gender TEXT;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS symptoms JSONB DEFAULT '[]';
ALTER TABLE cases ADD COLUMN IF NOT EXISTS vitals JSONB DEFAULT '[]';
ALTER TABLE cases ADD COLUMN IF NOT EXISTS lab_results JSONB DEFAULT '[]';
ALTER TABLE cases ADD COLUMN IF NOT EXISTS medications JSONB DEFAULT '[]';
ALTER TABLE cases ADD COLUMN IF NOT EXISTS agent_outputs JSONB DEFAULT '[]';
ALTER TABLE cases ADD COLUMN IF NOT EXISTS differential JSONB DEFAULT '[]';
ALTER TABLE cases ADD COLUMN IF NOT EXISTS risk_scores JSONB;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS agent_conflicts JSONB DEFAULT '[]';
ALTER TABLE cases ADD COLUMN IF NOT EXISTS notes JSONB DEFAULT '[]';
ALTER TABLE cases ADD COLUMN IF NOT EXISTS documents JSONB DEFAULT '[]';
ALTER TABLE cases ADD COLUMN IF NOT EXISTS top_diagnosis TEXT;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS top_diagnosis_confidence NUMERIC(5,2);

-- ------------------------------------------------------------
-- VITALS (normalized, for time-series queries)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vitals (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  patient_id        UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  case_id           UUID REFERENCES cases(id) ON DELETE SET NULL,
  bp_systolic       INTEGER,
  bp_diastolic      INTEGER,
  heart_rate        INTEGER,
  respiratory_rate  INTEGER,
  temperature_c     NUMERIC(4,1),
  spo2              NUMERIC(4,1),
  weight_kg         NUMERIC(5,1),
  height_cm         NUMERIC(5,1),
  bmi               NUMERIC(4,1),
  recorded_by       TEXT,
  recorded_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------
-- LAB RESULTS (normalized)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lab_results (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  patient_id      UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  case_id         UUID REFERENCES cases(id) ON DELETE SET NULL,
  test_name       TEXT NOT NULL,
  value           NUMERIC NOT NULL,
  unit            TEXT NOT NULL,
  reference_min   NUMERIC,
  reference_max   NUMERIC,
  status          TEXT NOT NULL DEFAULT 'normal' CHECK (status IN ('normal', 'low', 'high', 'critical')),
  panel           TEXT,
  recorded_by     TEXT,
  recorded_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------
-- AGENT OUTPUTS (normalized)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_outputs (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id         UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  agent_id        TEXT NOT NULL CHECK (agent_id IN ('nlp','hypothesis','lab','drug','temporal','evidence','imaging','epidemiological')),
  status          TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle','queued','running','complete','error')),
  confidence      NUMERIC(5,2),
  summary         TEXT,
  raw_output      JSONB DEFAULT '{}',
  sources_used    TEXT[] DEFAULT '{}',
  error_message   TEXT,
  started_at      TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  duration_ms     INTEGER,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(case_id, agent_id)
);

-- ------------------------------------------------------------
-- DIAGNOSIS CANDIDATES (normalized differential)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS diagnosis_candidates (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id                 UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  rank                    INTEGER NOT NULL,
  diagnosis_name          TEXT NOT NULL,
  icd_code                TEXT NOT NULL,
  confidence              NUMERIC(5,2) NOT NULL,
  agent_agreement_score   NUMERIC(5,2),
  supporting_evidence     JSONB DEFAULT '[]',
  contradicting_factors   TEXT[] DEFAULT '{}',
  drug_warnings           JSONB DEFAULT '[]',
  recommended_tests       TEXT[] DEFAULT '{}',
  doctor_decision         TEXT NOT NULL DEFAULT 'pending' CHECK (doctor_decision IN ('pending','accepted','rejected','modified')),
  doctor_note             TEXT,
  modified_diagnosis      TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------
-- RISK SCORES (normalized)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS risk_scores (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id           UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  deterioration_24h NUMERIC(5,2) NOT NULL DEFAULT 0,
  readmission_30d   NUMERIC(5,2) NOT NULL DEFAULT 0,
  icu_escalation    NUMERIC(5,2) NOT NULL DEFAULT 0,
  sepsis_score      NUMERIC(5,2) DEFAULT 0,
  cardiac_score     NUMERIC(5,2) DEFAULT 0,
  computed_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  model_version     TEXT DEFAULT 'v1.0'
);

-- ------------------------------------------------------------
-- AGENT CONFLICTS (normalized)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_conflicts (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id                 UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  agent1_id               TEXT NOT NULL,
  agent2_id               TEXT NOT NULL,
  conflict_type           TEXT NOT NULL,
  agent1_claim            TEXT NOT NULL,
  agent2_claim            TEXT NOT NULL,
  resolution              TEXT,
  resolved_by_orchestrator BOOLEAN DEFAULT FALSE,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------
-- ALERTS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS alerts (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id         UUID REFERENCES cases(id) ON DELETE CASCADE,
  patient_id      UUID REFERENCES patients(id) ON DELETE CASCADE,
  patient_name    TEXT NOT NULL,
  type            TEXT NOT NULL CHECK (type IN (
    'sepsis','cardiac','stroke','critical_vitals','drug_interaction',
    'high_risk','pipeline_complete','specialist_response','outbreak_nearby'
  )),
  severity        TEXT NOT NULL CHECK (severity IN ('critical','warning','info')),
  message         TEXT NOT NULL,
  detail          TEXT,
  triggered_by    TEXT NOT NULL,   -- agent_id | 'system' | 'ml_model' | 'rule_engine'
  triggered_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','reviewed','escalated','dismissed')),
  reviewed_by     TEXT,
  reviewed_at     TIMESTAMPTZ,
  organization_id UUID
);

-- ------------------------------------------------------------
-- PRESCRIPTIONS
-- case_id is nullable (vs original schema): prescriptions can be
-- issued outside a case workflow.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS prescriptions (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id           UUID REFERENCES cases(id) ON DELETE SET NULL,
  patient_id        UUID REFERENCES patients(id) ON DELETE SET NULL,
  patient_name      TEXT NOT NULL,
  doctor_id         TEXT NOT NULL DEFAULT 'system',
  doctor_name       TEXT NOT NULL DEFAULT '',
  diagnosis_name    TEXT NOT NULL DEFAULT '',
  diagnosis_icd     TEXT NOT NULL DEFAULT '',
  drugs             JSONB NOT NULL DEFAULT '[]',
  issued_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_until       TIMESTAMPTZ,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','cancelled')),
  qr_code_data      TEXT,
  follow_up_days    INTEGER,
  notes             TEXT,
  organization_id   UUID
);
