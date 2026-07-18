-- ============================================================
-- Migration 015: Longitudinal health record + reception dashboard
-- Run after 014 in the Supabase SQL editor.
-- ============================================================

-- Health record events — one row per interaction that contributes
-- to a patient's longitudinal record
CREATE TABLE IF NOT EXISTS health_record_events (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  patient_id        UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  organization_id   UUID NOT NULL,
  event_type        TEXT NOT NULL CHECK (event_type IN (
    'intake_call',          -- Aarogya voice intake session
    'doctor_call',          -- Doctor Line voice consultation
    'case_opened',          -- new case created
    'case_closed',          -- case resolved with outcome
    'diagnosis_accepted',   -- doctor accepted a differential diagnosis
    'prescription_issued',  -- prescription written
    'lab_result_added',     -- lab results recorded
    'vitals_recorded',      -- vitals entry added
    'document_uploaded',    -- file uploaded to vault
    'vault_indexed',        -- document processed and embedded
    'alert_triggered',      -- clinical alert fired for this patient
    'specialist_referral',  -- telemedicine referral created
    'follow_up_completed',  -- CHW home visit completed
    'clinical_note_added'   -- doctor added a note to a case
  )),
  case_id           UUID REFERENCES cases(id) ON DELETE SET NULL,
  voice_session_id  UUID REFERENCES voice_sessions(id) ON DELETE SET NULL,
  summary           TEXT NOT NULL,        -- human-readable summary of the event
  clinical_data     JSONB DEFAULT '{}',   -- structured clinical data from the event
  recorded_by       TEXT,                 -- clerk user ID or 'aarogya' or 'system'
  recorded_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_pinecone_indexed BOOLEAN DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_health_record_patient ON health_record_events(patient_id);
CREATE INDEX IF NOT EXISTS idx_health_record_org ON health_record_events(organization_id);
CREATE INDEX IF NOT EXISTS idx_health_record_type ON health_record_events(event_type);
CREATE INDEX IF NOT EXISTS idx_health_record_recorded_at ON health_record_events(recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_health_record_case ON health_record_events(case_id);

-- Active intake sessions visible to the reception dashboard
CREATE TABLE IF NOT EXISTS reception_queue (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id       UUID NOT NULL,
  voice_session_id      UUID NOT NULL REFERENCES voice_sessions(id) ON DELETE CASCADE,
  patient_id            UUID REFERENCES patients(id) ON DELETE SET NULL,
  patient_name          TEXT,
  chief_complaint       TEXT,
  urgency_level         TEXT CHECK (urgency_level IN ('routine', 'urgent', 'critical')),
  urgency_reason        TEXT,
  live_transcript       TEXT DEFAULT '',
  suggested_doctors     JSONB DEFAULT '[]',
  extracted_symptoms    TEXT[] DEFAULT '{}',
  extracted_medications TEXT[] DEFAULT '{}',
  status                TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'transferred', 'abandoned')),
  call_started_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  call_ended_at         TIMESTAMPTZ,
  assigned_to_doctor_id TEXT,
  UNIQUE(voice_session_id)
);

CREATE INDEX IF NOT EXISTS idx_reception_queue_org ON reception_queue(organization_id);
CREATE INDEX IF NOT EXISTS idx_reception_queue_status ON reception_queue(status, organization_id);
CREATE INDEX IF NOT EXISTS idx_reception_queue_started ON reception_queue(call_started_at DESC);

-- Post-call artifacts on voice sessions
ALTER TABLE voice_sessions
  ADD COLUMN IF NOT EXISTS conversation_summary TEXT;
ALTER TABLE voice_sessions
  ADD COLUMN IF NOT EXISTS extracted_clinical_data JSONB DEFAULT '{}';
ALTER TABLE voice_sessions
  ADD COLUMN IF NOT EXISTS health_record_event_id UUID
    REFERENCES health_record_events(id) ON DELETE SET NULL;
