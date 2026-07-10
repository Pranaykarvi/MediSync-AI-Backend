-- Feature 4: Unified voice-agent sessions

CREATE TABLE IF NOT EXISTS voice_sessions (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  access_token        TEXT UNIQUE,
  persona             TEXT NOT NULL
    CHECK (persona IN ('patient_intake', 'doctor_dictation', 'appointment_taker')),
  channel             TEXT NOT NULL
    CHECK (channel IN ('web_session', 'in_app', 'phone')),
  organization_id     UUID REFERENCES organizations(id),
  patient_id          UUID REFERENCES patients(id),
  case_id             UUID REFERENCES cases(id),
  transcript          JSONB NOT NULL DEFAULT '[]',
  draft_notes         TEXT,
  structured_intake   JSONB,
  metadata            JSONB NOT NULL DEFAULT '{}',
  status              TEXT NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'completed', 'escalated', 'abandoned')),
  escalation_reason   TEXT,
  started_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at            TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_voice_sessions_org ON voice_sessions (organization_id);
CREATE INDEX IF NOT EXISTS idx_voice_sessions_persona ON voice_sessions (persona);
CREATE INDEX IF NOT EXISTS idx_voice_sessions_status ON voice_sessions (status);
CREATE INDEX IF NOT EXISTS idx_voice_sessions_access_token ON voice_sessions (access_token);
