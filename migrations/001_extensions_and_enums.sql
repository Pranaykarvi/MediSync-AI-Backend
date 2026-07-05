-- ============================================================
-- 001_extensions_and_enums.sql
-- Extensions required by the MediSync AI schema.
--
-- Note: this schema intentionally uses CHECK constraints instead of
-- Postgres ENUM types (matching src/db/schema.sql and the service
-- layer), so no CREATE TYPE statements are needed. The DO-guard
-- pattern is shown below in case enums are introduced later.
-- Safe to re-run.
-- ============================================================

-- UUID generation (uuid_generate_v4)
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Trigram text search (used by the patients name index)
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- Example guard pattern for future enum types (no-op today):
-- DO $$
-- BEGIN
--   IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'some_enum') THEN
--     CREATE TYPE some_enum AS ENUM ('a', 'b');
--   END IF;
-- END
-- $$;
