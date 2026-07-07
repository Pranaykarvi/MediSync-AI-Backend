-- Prevent any role from modifying or deleting audit_log rows.
-- The service-role key bypasses RLS but not explicit REVOKE grants at the
-- schema/table level, so this is the right layer for immutability.
--
-- Run this in the Supabase SQL editor as a Postgres superuser.

REVOKE UPDATE ON audit_log FROM service_role;
REVOKE DELETE ON audit_log FROM service_role;

-- Deny the same to the anon and authenticated roles (defence in depth).
REVOKE UPDATE ON audit_log FROM anon;
REVOKE DELETE ON audit_log FROM anon;
REVOKE UPDATE ON audit_log FROM authenticated;
REVOKE DELETE ON audit_log FROM authenticated;
