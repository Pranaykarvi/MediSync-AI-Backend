-- ============================================================
-- 002_core_tables.sql
-- Core tables: organizations, users, patients, cases,
-- case_notes, uploaded_documents.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS + guarded ALTERs).
-- ============================================================

-- ------------------------------------------------------------
-- ORGANIZATIONS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organizations (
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

-- ------------------------------------------------------------
-- USERS
-- Not present in the original schema.sql but required by the
-- service layer (userService: list/role-update/deactivate).
-- organization_id is TEXT because the backend uses Clerk org
-- slugs / env ORG_ID strings (e.g. 'org-default'), not UUIDs.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  clerk_user_id   TEXT UNIQUE NOT NULL,
  email           TEXT NOT NULL,
  name            TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'doctor' CHECK (role IN ('admin','doctor','nurse','chw','researcher')),
  specialty       TEXT,
  organization_id TEXT NOT NULL DEFAULT 'org-default',
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------
-- PATIENTS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS patients (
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

-- ------------------------------------------------------------
-- CASES
-- pipeline_error added vs schema.sql: the pipeline job tracker
-- (repository get/setPipelineJob) persists the failure reason.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cases (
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
  pipeline_error          TEXT,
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

-- Guarded ALTER for databases created from the original schema.sql
ALTER TABLE cases ADD COLUMN IF NOT EXISTS pipeline_error TEXT;

-- ------------------------------------------------------------
-- CASE NOTES
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS case_notes (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id     UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  author_id   TEXT NOT NULL,       -- clerk user ID
  author_name TEXT NOT NULL,
  content     TEXT NOT NULL,
  language    TEXT DEFAULT 'en-IN',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------
-- UPLOADED DOCUMENTS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS uploaded_documents (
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
