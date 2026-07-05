-- ============================================================
-- MediSync AI Database Schema
-- Run in Supabase SQL Editor (Dashboard → SQL Editor → New query)
-- ============================================================

-- Enable UUID generation
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";  -- for text search

-- ============================================================
-- PATIENTS
-- ============================================================
CREATE TABLE patients (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  abha_id           TEXT UNIQUE,
  name              TEXT NOT NULL,
  date_of_birth     DATE NOT NULL,
  gender            TEXT NOT NULL CHECK (gender IN ('male', 'female', 'other')),
  contact           TEXT,
  email             TEXT,
  language          TEXT NOT NULL DEFAULT 'en-IN',
  blood_group       TEXT,
  district          TEXT,
  state             TEXT,
  pincode           TEXT,
  tier              TEXT NOT NULL DEFAULT 'urban' CHECK (tier IN ('rural', 'semi-urban', 'urban')),
  chronic_conditions TEXT[] DEFAULT '{}',
  allergies         TEXT[] DEFAULT '{}',
  registered_by     TEXT,        -- clerk user ID of registering doctor
  organization_id   UUID,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_patients_abha_id ON patients(abha_id);
CREATE INDEX idx_patients_name ON patients USING gin(name gin_trgm_ops);
CREATE INDEX idx_patients_organization ON patients(organization_id);

-- ============================================================
-- CASES
-- ============================================================
CREATE TABLE cases (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  patient_id              UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
  status                  TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed', 'pending_review', 'critical')),
  triage_level            TEXT NOT NULL DEFAULT 'green' CHECK (triage_level IN ('green', 'yellow', 'orange', 'red')),
  chief_complaint         TEXT NOT NULL,
  clinical_notes          TEXT,
  language                TEXT NOT NULL DEFAULT 'en-IN',
  department              TEXT,
  assigned_doctor_id      TEXT,         -- clerk user ID
  assigned_doctor_name    TEXT,
  pipeline_status         TEXT NOT NULL DEFAULT 'idle' CHECK (pipeline_status IN ('idle', 'running', 'complete', 'error')),
  pipeline_started_at     TIMESTAMPTZ,
  pipeline_completed_at   TIMESTAMPTZ,
  pipeline_duration_ms    INTEGER,
  inter_agent_agreement   NUMERIC(5,2), -- 0-100
  final_diagnosis         TEXT,
  final_icd_code          TEXT,
  outcome                 TEXT,
  organization_id         UUID,
  collaborator_ids        TEXT[] DEFAULT '{}',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at               TIMESTAMPTZ
);

CREATE INDEX idx_cases_patient_id ON cases(patient_id);
CREATE INDEX idx_cases_status ON cases(status);
CREATE INDEX idx_cases_triage ON cases(triage_level);
CREATE INDEX idx_cases_pipeline_status ON cases(pipeline_status);
CREATE INDEX idx_cases_assigned_doctor ON cases(assigned_doctor_id);
CREATE INDEX idx_cases_organization ON cases(organization_id);
CREATE INDEX idx_cases_created_at ON cases(created_at DESC);

-- ============================================================
-- VITALS
-- ============================================================
CREATE TABLE vitals (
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
  recorded_by       TEXT,       -- clerk user ID
  recorded_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_vitals_patient_id ON vitals(patient_id);
CREATE INDEX idx_vitals_case_id ON vitals(case_id);
CREATE INDEX idx_vitals_recorded_at ON vitals(recorded_at DESC);

-- ============================================================
-- LAB RESULTS
-- ============================================================
CREATE TABLE lab_results (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  patient_id      UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  case_id         UUID REFERENCES cases(id) ON DELETE SET NULL,
  test_name       TEXT NOT NULL,
  value           NUMERIC NOT NULL,
  unit            TEXT NOT NULL,
  reference_min   NUMERIC,
  reference_max   NUMERIC,
  status          TEXT NOT NULL DEFAULT 'normal' CHECK (status IN ('normal', 'low', 'high', 'critical')),
  panel           TEXT,         -- 'CBC', 'LFT', 'RFT', 'Glucose', etc.
  recorded_by     TEXT,
  recorded_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_lab_results_patient_id ON lab_results(patient_id);
CREATE INDEX idx_lab_results_case_id ON lab_results(case_id);

-- ============================================================
-- AGENT OUTPUTS
-- ============================================================
CREATE TABLE agent_outputs (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id         UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  agent_id        TEXT NOT NULL CHECK (agent_id IN ('nlp','hypothesis','lab','drug','temporal','evidence','imaging','epidemiological')),
  status          TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle','queued','running','complete','error')),
  confidence      NUMERIC(5,2),      -- 0-100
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

CREATE INDEX idx_agent_outputs_case_id ON agent_outputs(case_id);
CREATE INDEX idx_agent_outputs_agent_id ON agent_outputs(agent_id);
CREATE INDEX idx_agent_outputs_status ON agent_outputs(status);

-- ============================================================
-- DIAGNOSIS CANDIDATES (differential)
-- ============================================================
CREATE TABLE diagnosis_candidates (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id                 UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  rank                    INTEGER NOT NULL,
  diagnosis_name          TEXT NOT NULL,
  icd_code                TEXT NOT NULL,
  confidence              NUMERIC(5,2) NOT NULL,  -- 0-100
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

CREATE INDEX idx_diagnosis_candidates_case_id ON diagnosis_candidates(case_id);
CREATE INDEX idx_diagnosis_candidates_rank ON diagnosis_candidates(case_id, rank);

-- ============================================================
-- RISK SCORES
-- ============================================================
CREATE TABLE risk_scores (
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

CREATE INDEX idx_risk_scores_case_id ON risk_scores(case_id);

-- ============================================================
-- AGENT CONFLICTS
-- ============================================================
CREATE TABLE agent_conflicts (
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

CREATE INDEX idx_agent_conflicts_case_id ON agent_conflicts(case_id);

-- ============================================================
-- CASE NOTES
-- ============================================================
CREATE TABLE case_notes (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id     UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  author_id   TEXT NOT NULL,       -- clerk user ID
  author_name TEXT NOT NULL,
  content     TEXT NOT NULL,
  language    TEXT DEFAULT 'en-IN',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_case_notes_case_id ON case_notes(case_id);

-- ============================================================
-- UPLOADED DOCUMENTS
-- ============================================================
CREATE TABLE uploaded_documents (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id         UUID REFERENCES cases(id) ON DELETE CASCADE,
  patient_id      UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  file_name       TEXT NOT NULL,
  file_type       TEXT NOT NULL CHECK (file_type IN ('pdf', 'image', 'dicom')),
  storage_path    TEXT NOT NULL,   -- Supabase Storage path
  public_url      TEXT,
  ocr_text        TEXT,
  ocr_status      TEXT DEFAULT 'pending' CHECK (ocr_status IN ('pending','processing','complete','failed')),
  file_size_bytes INTEGER,
  description     TEXT,
  uploaded_by     TEXT,            -- clerk user ID
  uploaded_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_uploaded_documents_case_id ON uploaded_documents(case_id);
CREATE INDEX idx_uploaded_documents_patient_id ON uploaded_documents(patient_id);

-- ============================================================
-- ALERTS
-- ============================================================
CREATE TABLE alerts (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id         UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  patient_id      UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  patient_name    TEXT NOT NULL,
  type            TEXT NOT NULL CHECK (type IN (
    'sepsis','cardiac','stroke','critical_vitals','drug_interaction',
    'high_risk','pipeline_complete','specialist_response','outbreak_nearby'
  )),
  severity        TEXT NOT NULL CHECK (severity IN ('critical','warning','info')),
  message         TEXT NOT NULL,
  detail          TEXT,
  triggered_by    TEXT NOT NULL,   -- agent_id or 'system' or 'ml_model' or 'rule_engine'
  triggered_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','reviewed','escalated','dismissed')),
  reviewed_by     TEXT,
  reviewed_at     TIMESTAMPTZ,
  organization_id UUID
);

CREATE INDEX idx_alerts_case_id ON alerts(case_id);
CREATE INDEX idx_alerts_patient_id ON alerts(patient_id);
CREATE INDEX idx_alerts_severity ON alerts(severity);
CREATE INDEX idx_alerts_status ON alerts(status);
CREATE INDEX idx_alerts_triggered_at ON alerts(triggered_at DESC);
CREATE INDEX idx_alerts_organization ON alerts(organization_id);

-- ============================================================
-- PRESCRIPTIONS
-- ============================================================
CREATE TABLE prescriptions (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id           UUID NOT NULL REFERENCES cases(id) ON DELETE RESTRICT,
  patient_id        UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
  patient_name      TEXT NOT NULL,
  doctor_id         TEXT NOT NULL,    -- clerk user ID
  doctor_name       TEXT NOT NULL,
  diagnosis_name    TEXT NOT NULL,
  diagnosis_icd     TEXT NOT NULL,
  drugs             JSONB NOT NULL DEFAULT '[]',
  issued_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_until       TIMESTAMPTZ,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','cancelled')),
  qr_code_data      TEXT,
  follow_up_days    INTEGER,
  notes             TEXT,
  organization_id   UUID
);

CREATE INDEX idx_prescriptions_case_id ON prescriptions(case_id);
CREATE INDEX idx_prescriptions_patient_id ON prescriptions(patient_id);
CREATE INDEX idx_prescriptions_doctor_id ON prescriptions(doctor_id);
CREATE INDEX idx_prescriptions_status ON prescriptions(status);

-- ============================================================
-- TELEMEDICINE SESSIONS
-- ============================================================
CREATE TABLE telemedicine_sessions (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id         UUID REFERENCES cases(id) ON DELETE SET NULL,
  patient_id      UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  doctor_id       TEXT NOT NULL,
  specialist_id   TEXT,
  session_type    TEXT NOT NULL CHECK (session_type IN ('consultation','specialist_referral','follow_up')),
  status          TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','active','completed','cancelled','no_show')),
  scheduled_at    TIMESTAMPTZ NOT NULL,
  started_at      TIMESTAMPTZ,
  ended_at        TIMESTAMPTZ,
  duration_min    INTEGER,
  notes           TEXT,
  recording_url   TEXT,
  organization_id UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_telemedicine_sessions_patient_id ON telemedicine_sessions(patient_id);
CREATE INDEX idx_telemedicine_sessions_doctor_id ON telemedicine_sessions(doctor_id);
CREATE INDEX idx_telemedicine_sessions_status ON telemedicine_sessions(status);

-- ============================================================
-- COMMUNITY HEALTH WORKERS
-- ============================================================
CREATE TABLE community_health_workers (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  clerk_user_id   TEXT UNIQUE NOT NULL,
  name            TEXT NOT NULL,
  worker_type     TEXT NOT NULL CHECK (worker_type IN ('ASHA','ANM','MPW','other')),
  assigned_village TEXT,
  assigned_district TEXT,
  assigned_state  TEXT,
  phone           TEXT,
  is_active       BOOLEAN DEFAULT TRUE,
  organization_id UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE community_health_visits (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  worker_id       UUID NOT NULL REFERENCES community_health_workers(id),
  patient_id      UUID NOT NULL REFERENCES patients(id),
  visit_type      TEXT NOT NULL CHECK (visit_type IN ('routine','follow_up','emergency','vaccination')),
  status          TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','missed')),
  scheduled_at    TIMESTAMPTZ NOT NULL,
  completed_at    TIMESTAMPTZ,
  notes           TEXT,
  vitals_recorded BOOLEAN DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE community_health_referrals (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  worker_id       UUID NOT NULL REFERENCES community_health_workers(id),
  patient_id      UUID NOT NULL REFERENCES patients(id),
  referred_to     TEXT NOT NULL,    -- facility name
  reason          TEXT NOT NULL,
  urgency         TEXT NOT NULL CHECK (urgency IN ('routine','urgent','emergency')),
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','completed','rejected')),
  referred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes           TEXT
);

-- ============================================================
-- HOSPITAL OPERATIONS
-- ============================================================
CREATE TABLE beds (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  bed_number      TEXT NOT NULL,
  ward            TEXT NOT NULL,
  ward_type       TEXT NOT NULL CHECK (ward_type IN ('general','icu','emergency','maternity','pediatric','private')),
  status          TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','occupied','maintenance','reserved')),
  patient_id      UUID REFERENCES patients(id) ON DELETE SET NULL,
  case_id         UUID REFERENCES cases(id) ON DELETE SET NULL,
  admitted_at     TIMESTAMPTZ,
  organization_id UUID,
  UNIQUE(bed_number, organization_id)
);

CREATE INDEX idx_beds_organization ON beds(organization_id);
CREATE INDEX idx_beds_status ON beds(status);

CREATE TABLE ot_schedule (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  patient_id      UUID NOT NULL REFERENCES patients(id),
  case_id         UUID REFERENCES cases(id),
  procedure_name  TEXT NOT NULL,
  surgeon_id      TEXT NOT NULL,
  surgeon_name    TEXT NOT NULL,
  ot_number       TEXT,
  scheduled_start TIMESTAMPTZ NOT NULL,
  scheduled_end   TIMESTAMPTZ NOT NULL,
  actual_start    TIMESTAMPTZ,
  actual_end      TIMESTAMPTZ,
  status          TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','in_progress','completed','cancelled','postponed')),
  notes           TEXT,
  organization_id UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE pharmacy_inventory (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  drug_name       TEXT NOT NULL,
  generic_name    TEXT NOT NULL,
  category        TEXT,
  stock_units     INTEGER NOT NULL DEFAULT 0,
  min_threshold   INTEGER NOT NULL DEFAULT 50,
  unit_cost_inr   NUMERIC(10,2),
  is_nlem         BOOLEAN DEFAULT FALSE,
  last_restocked  TIMESTAMPTZ,
  organization_id UUID,
  UNIQUE(generic_name, organization_id)
);

CREATE INDEX idx_pharmacy_organization ON pharmacy_inventory(organization_id);

-- ============================================================
-- AUDIT LOG
-- ============================================================
CREATE TABLE audit_log (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  actor_id    TEXT NOT NULL,        -- clerk user ID or 'system'
  actor_name  TEXT,
  actor_role  TEXT,
  action_type TEXT NOT NULL,        -- e.g. 'case_created', 'pipeline_triggered', 'diagnosis_accepted'
  entity_type TEXT NOT NULL,        -- e.g. 'case', 'patient', 'prescription'
  entity_id   UUID,
  description TEXT,
  metadata    JSONB DEFAULT '{}',
  ip_address  TEXT,
  user_agent  TEXT,
  organization_id UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_log_actor_id ON audit_log(actor_id);
CREATE INDEX idx_audit_log_action_type ON audit_log(action_type);
CREATE INDEX idx_audit_log_entity_id ON audit_log(entity_id);
CREATE INDEX idx_audit_log_created_at ON audit_log(created_at DESC);
CREATE INDEX idx_audit_log_organization ON audit_log(organization_id);

-- ============================================================
-- RESEARCH EXPORTS
-- ============================================================
CREATE TABLE research_exports (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  requested_by    TEXT NOT NULL,     -- clerk user ID
  date_from       DATE NOT NULL,
  date_to         DATE NOT NULL,
  conditions      TEXT[] DEFAULT '{}',
  districts       TEXT[] DEFAULT '{}',
  fields_included TEXT[] DEFAULT '{}',
  export_format   TEXT NOT NULL CHECK (export_format IN ('fhir_r4','csv')),
  record_count    INTEGER,
  status          TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','ready','expired','failed')),
  download_url    TEXT,
  expires_at      TIMESTAMPTZ,
  error_message   TEXT,
  organization_id UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- ORGANIZATIONS
-- ============================================================
CREATE TABLE organizations (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name            TEXT NOT NULL,
  type            TEXT NOT NULL CHECK (type IN ('phc','district_hospital','multi_specialty','clinic','diagnostic_center')),
  tier            TEXT NOT NULL DEFAULT 'urban' CHECK (tier IN ('rural','semi-urban','urban')),
  district        TEXT,
  state           TEXT,
  pincode         TEXT,
  abdm_facility_id TEXT,
  fhir_endpoint   TEXT,
  subscription_plan TEXT NOT NULL DEFAULT 'free' CHECK (subscription_plan IN ('free','clinic','enterprise')),
  subscription_valid_until TIMESTAMPTZ,
  is_active       BOOLEAN DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- HELPER FUNCTIONS
-- ============================================================

-- Auto-update updated_at on patients and cases
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER patients_updated_at BEFORE UPDATE ON patients
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER cases_updated_at BEFORE UPDATE ON cases
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER diagnosis_candidates_updated_at BEFORE UPDATE ON diagnosis_candidates
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER case_notes_updated_at BEFORE UPDATE ON case_notes
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
