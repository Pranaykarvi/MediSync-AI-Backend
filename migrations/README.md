# MediSync AI — Supabase Migrations

SQL files to set up the MediSync AI database on Supabase. Run them **in order** in the Supabase SQL Editor.

## How to run

1. Open your Supabase project → **SQL Editor** → **New query**
2. Paste the contents of each file below, one at a time, in this order, and click **Run**:

| Order | File | What it creates |
|-------|------|-----------------|
| 1 | `001_extensions_and_enums.sql` | `uuid-ossp`, `pg_trgm` extensions |
| 2 | `002_core_tables.sql` | `organizations`, `users`, `patients`, `cases`, `case_notes`, `uploaded_documents` |
| 3 | `003_clinical_tables.sql` | Case JSONB columns + `vitals`, `lab_results`, `agent_outputs`, `diagnosis_candidates`, `risk_scores`, `agent_conflicts`, `alerts`, `prescriptions` |
| 4 | `004_operations_tables.sql` | `telemedicine_sessions`, community health tables, `beds`, `ot_schedule`, `pharmacy_inventory`, `audit_log`, `research_exports` |
| 5 | `005_indexes.sql` | All indexes |
| 6 | `006_functions_and_triggers.sql` | `updated_at` triggers + analytics RPC functions |
| 7 | `007_audit_immutability.sql` | Revoke UPDATE/DELETE on clinical `audit_log` |
| 8 | `008_onboarding_tables.sql` | `demo_requests`, `organization_members`, `platform_audit_log` |
| 9 | `009_pipeline_runs_and_debate.sql` | `pipeline_runs`, debate columns on `agent_conflicts` |
| 10 | `010_voice_sessions.sql` | `voice_sessions` (Feature 4 voice framework) |
| 11 | `011_vault_and_memory.sql` | `document_embeddings`, `patient_conversation_memory` (Feature 5 vault + memory) |
| 12 | `012_specialization.sql` | `specialization` column on `organization_members` |
| 13 | `013_doctor_line_persona_constraint.sql` | Adds `doctor_line` to the `voice_sessions` persona CHECK — **required** for the Doctor Line voice persona |
| 14 | `014_tenant_isolation.sql` | `in_progress` demo-request status, `organization_id` on community health visits/referrals, org-scoped analytics RPCs (drops the unscoped cross-tenant variants) — **required** after the tenant-isolation hardening |
| 15 | `015_health_record_and_reception.sql` | `health_record_events` (longitudinal record), `reception_queue` (live intake dashboard), post-call columns on `voice_sessions` — **required** for the reception dashboard and health timeline |

Every file is **idempotent** — re-running is safe (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, guarded `ALTER`s, `CREATE OR REPLACE FUNCTION`).

## After running

Set these in the backend `.env`:

```
SUPABASE_URL=https://<your-project>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service role key from Project Settings → API>
```

The backend **requires** Supabase — it exits at startup with a clear error if these are missing. There is no in-memory/seed fallback anymore.

## Design notes

- **Case sub-entities are JSONB.** The API reads/writes vitals, lab results, agent outputs, the ranked differential, notes, and risk scores as JSON arrays on the `cases` row (`vitals`, `lab_results`, `agent_outputs`, `differential`, `notes`, `risk_scores`, …). The normalized tables (`vitals`, `lab_results`, `agent_outputs`, `diagnosis_candidates`, …) also exist for reporting and future normalization.
- **`audit_log.entity_id` is TEXT**, not UUID — services log emails and non-UUID ids.
- **Analytics are computed live** by the RPC functions in `006` (`analytics_summary`, `diagnostic_accuracy_daily`, `case_volume_daily`, `top_conditions`, `agent_disagreement_by_department`, `confidence_calibration`) — no precomputed analytics tables. With an empty database, charts will be empty until real cases flow through the pipeline.
- **Row Level Security** is not enabled — the backend uses the service-role key, which bypasses RLS. Do not expose the service-role key to any client.
