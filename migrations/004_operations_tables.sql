-- ============================================================
-- 004_operations_tables.sql
-- Telemedicine, community health, hospital operations
-- (beds / OT / pharmacy), audit log, research exports.
--
-- Deviations from src/db/schema.sql (all driven by the shapes the
-- service layer actually reads/writes):
--   * telemedicine_sessions gains patient_name / doctor_name /
--     specialist_name columns and session_type defaults.
--   * audit_log.entity_id is TEXT (services log emails, EXP-… ids).
--   * beds gains patient_name + risk_score.
--   * community_patients is new (CHW dashboard patient list).
--   * community_health_visits / referrals use TEXT patient ids +
--     denormalized patient_name to match the API payloads.
-- Safe to re-run.
-- ============================================================

-- ------------------------------------------------------------
-- TELEMEDICINE SESSIONS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS telemedicine_sessions (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id         UUID REFERENCES cases(id) ON DELETE SET NULL,
  patient_id      UUID REFERENCES patients(id) ON DELETE CASCADE,
  patient_name    TEXT NOT NULL DEFAULT '',
  doctor_id       TEXT NOT NULL DEFAULT '',
  doctor_name     TEXT NOT NULL DEFAULT '',
  specialist_id   TEXT,
  specialist_name TEXT,
  session_type    TEXT NOT NULL DEFAULT 'consultation' CHECK (session_type IN ('consultation','specialist_referral','follow_up')),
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

ALTER TABLE telemedicine_sessions ADD COLUMN IF NOT EXISTS patient_name TEXT NOT NULL DEFAULT '';
ALTER TABLE telemedicine_sessions ADD COLUMN IF NOT EXISTS doctor_name TEXT NOT NULL DEFAULT '';
ALTER TABLE telemedicine_sessions ADD COLUMN IF NOT EXISTS specialist_name TEXT;

-- ------------------------------------------------------------
-- COMMUNITY HEALTH
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS community_patients (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name            TEXT NOT NULL,
  abha_id         TEXT,
  village         TEXT NOT NULL DEFAULT '',
  last_visit      TIMESTAMPTZ,
  risk_level      TEXT NOT NULL DEFAULT 'low' CHECK (risk_level IN ('low','medium','high','critical')),
  organization_id UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS community_health_visits (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  patient_id      TEXT NOT NULL,
  patient_name    TEXT NOT NULL DEFAULT '',
  visit_type      TEXT NOT NULL DEFAULT 'routine' CHECK (visit_type IN ('routine','follow_up','emergency','vaccination')),
  status          TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','missed')),
  purpose         TEXT NOT NULL DEFAULT '',
  scheduled_at    TIMESTAMPTZ NOT NULL,
  completed_at    TIMESTAMPTZ,
  notes           TEXT,
  vitals_recorded BOOLEAN DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS community_health_referrals (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  patient_id      TEXT NOT NULL,
  patient_name    TEXT NOT NULL DEFAULT '',
  facility        TEXT NOT NULL DEFAULT '',
  reason          TEXT NOT NULL DEFAULT '',
  urgency         TEXT NOT NULL DEFAULT 'routine' CHECK (urgency IN ('routine','urgent','emergency')),
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','completed','rejected')),
  referred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes           TEXT
);

-- ------------------------------------------------------------
-- HOSPITAL OPERATIONS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS beds (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  bed_number      TEXT NOT NULL,
  ward            TEXT NOT NULL,
  ward_type       TEXT NOT NULL DEFAULT 'general' CHECK (ward_type IN ('general','icu','emergency','maternity','pediatric','private')),
  status          TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','occupied','maintenance','reserved')),
  patient_id      UUID REFERENCES patients(id) ON DELETE SET NULL,
  patient_name    TEXT,
  risk_score      NUMERIC(4,2),
  case_id         UUID REFERENCES cases(id) ON DELETE SET NULL,
  admitted_at     TIMESTAMPTZ,
  organization_id UUID,
  UNIQUE(bed_number, organization_id)
);

ALTER TABLE beds ADD COLUMN IF NOT EXISTS patient_name TEXT;
ALTER TABLE beds ADD COLUMN IF NOT EXISTS risk_score NUMERIC(4,2);

CREATE TABLE IF NOT EXISTS ot_schedule (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  patient_id      UUID REFERENCES patients(id) ON DELETE SET NULL,
  patient_name    TEXT NOT NULL DEFAULT '',
  case_id         UUID REFERENCES cases(id) ON DELETE SET NULL,
  procedure_name  TEXT NOT NULL,
  surgeon_id      TEXT NOT NULL DEFAULT '',
  surgeon_name    TEXT NOT NULL DEFAULT '',
  ot_number       TEXT,
  scheduled_start TIMESTAMPTZ NOT NULL,
  scheduled_end   TIMESTAMPTZ,
  actual_start    TIMESTAMPTZ,
  actual_end      TIMESTAMPTZ,
  status          TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','in_progress','completed','cancelled','postponed')),
  notes           TEXT,
  organization_id UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE ot_schedule ADD COLUMN IF NOT EXISTS patient_name TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS pharmacy_inventory (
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

-- ------------------------------------------------------------
-- AUDIT LOG (entity_id is TEXT: services log non-UUID ids)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_log (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  actor_id    TEXT NOT NULL,
  actor_name  TEXT,
  actor_role  TEXT,
  action_type TEXT NOT NULL,
  entity_type TEXT,
  entity_id   TEXT,
  description TEXT,
  metadata    JSONB DEFAULT '{}',
  ip_address  TEXT,
  user_agent  TEXT,
  organization_id UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------
-- RESEARCH EXPORTS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS research_exports (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  requested_by    TEXT NOT NULL DEFAULT 'system',
  date_from       DATE,
  date_to         DATE,
  conditions      TEXT[] DEFAULT '{}',
  districts       TEXT[] DEFAULT '{}',
  fields_included TEXT[] DEFAULT '{}',
  export_format   TEXT NOT NULL DEFAULT 'csv' CHECK (export_format IN ('fhir_r4','csv')),
  record_count    INTEGER,
  status          TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','ready','expired','failed')),
  download_url    TEXT,
  expires_at      TIMESTAMPTZ,
  error_message   TEXT,
  organization_id UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
