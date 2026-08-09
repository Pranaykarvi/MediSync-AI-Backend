-- Migration 016 — follow-up reminder tracking + first-class community vitals
-- Enables the follow-up reminder cron job and lets community vitals be stored
-- in a real table (community patients use TEXT ids, so they cannot live in the
-- clinical `vitals` table whose patient_id is a UUID FK to patients).

-- ---------------------------------------------------------------------------
-- Follow-up tracking on prescriptions
-- ---------------------------------------------------------------------------
ALTER TABLE prescriptions
  ADD COLUMN IF NOT EXISTS follow_up_date TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS follow_up_notified BOOLEAN NOT NULL DEFAULT FALSE;

-- Backfill follow_up_date from follow_up_days on existing rows.
UPDATE prescriptions
  SET follow_up_date = issued_at + (follow_up_days * INTERVAL '1 day')
  WHERE follow_up_days IS NOT NULL
    AND follow_up_days > 0
    AND follow_up_date IS NULL;

CREATE INDEX IF NOT EXISTS idx_prescriptions_follow_up
  ON prescriptions(follow_up_date, follow_up_notified)
  WHERE follow_up_date IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Community health vitals (TEXT patient ids, not a UUID FK to patients)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS community_vitals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  community_patient_id TEXT NOT NULL,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  visit_id UUID REFERENCES community_health_visits(id) ON DELETE SET NULL,
  bp_systolic INTEGER,
  bp_diastolic INTEGER,
  heart_rate INTEGER,
  temperature_c NUMERIC(4,1),
  spo2 NUMERIC(4,1),
  weight_kg NUMERIC(5,1),
  height_cm NUMERIC(5,1),
  recorded_by TEXT,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_community_vitals_patient
  ON community_vitals(community_patient_id);
CREATE INDEX IF NOT EXISTS idx_community_vitals_org
  ON community_vitals(organization_id);
CREATE INDEX IF NOT EXISTS idx_community_vitals_recorded
  ON community_vitals(recorded_at DESC);
