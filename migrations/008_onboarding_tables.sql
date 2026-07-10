-- Feature 2: Hospital onboarding / provisioning tables

CREATE TABLE IF NOT EXISTS demo_requests (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  hospital_name   TEXT NOT NULL,
  contact_name    TEXT NOT NULL,
  contact_email   TEXT NOT NULL,
  contact_phone   TEXT,
  tier_interest   TEXT CHECK (tier_interest IN ('rural', 'semi-urban', 'urban')),
  message         TEXT,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by     TEXT,
  reviewed_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_demo_requests_status ON demo_requests (status);
CREATE INDEX IF NOT EXISTS idx_demo_requests_created_at ON demo_requests (created_at DESC);

CREATE TABLE IF NOT EXISTS organization_members (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id       UUID NOT NULL REFERENCES organizations(id),
  clerk_user_id         TEXT NOT NULL UNIQUE,
  email                 TEXT NOT NULL,
  name                  TEXT,
  role                  TEXT NOT NULL CHECK (role IN (
    'hospital_admin', 'doctor', 'nurse', 'front_desk', 'community_health_worker'
  )),
  status                TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'disabled')),
  must_reset_password   BOOLEAN NOT NULL DEFAULT TRUE,
  invited_by            TEXT,
  invited_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  activated_at          TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_org_members_org ON organization_members (organization_id);
CREATE INDEX IF NOT EXISTS idx_org_members_email ON organization_members (email);
CREATE INDEX IF NOT EXISTS idx_org_members_clerk ON organization_members (clerk_user_id);

CREATE TABLE IF NOT EXISTS platform_audit_log (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  actor_clerk_id          TEXT NOT NULL,
  action_type             TEXT NOT NULL,
  target_organization_id  UUID REFERENCES organizations(id),
  description             TEXT,
  metadata                JSONB,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_platform_audit_created ON platform_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_audit_org ON platform_audit_log (target_organization_id);

REVOKE UPDATE, DELETE ON platform_audit_log FROM PUBLIC;
REVOKE UPDATE, DELETE ON platform_audit_log FROM anon;
REVOKE UPDATE, DELETE ON platform_audit_log FROM authenticated;
REVOKE UPDATE, DELETE ON platform_audit_log FROM service_role;
