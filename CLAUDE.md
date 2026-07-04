# MediSync AI Backend

## Project Overview
MediSync AI is a full-stack B2B SaaS clinical intelligence platform for healthcare providers across rural and urban India. This is the backend API server.

## Stack
- **Runtime**: Node.js 20+
- **Framework**: Express.js with TypeScript
- **Database**: Supabase (PostgreSQL)
- **Vector DB**: Pinecone (for clinical knowledge retrieval)
- **AI**: OpenAI GPT-4o (multi-agent orchestration)
- **Auth**: Clerk JWT verification middleware
- **Voice**: Ultravox API
- **SMS/WhatsApp**: Twilio
- **Email**: Resend
- **Validation**: Zod
- **ORM**: Supabase client (direct SQL + RLS)

## API Route Groups
- `POST /api/v1/cases` — Create case
- `GET /api/v1/cases` — List cases (paginated, filtered)
- `GET /api/v1/cases/:id` — Get case with differential
- `PUT /api/v1/cases/:id` — Update case
- `POST /api/v1/cases/:id/pipeline/trigger` — Trigger multi-agent pipeline
- `GET /api/v1/cases/:id/pipeline/status` — Poll pipeline status
- `POST /api/v1/cases/:id/differential/:diagId/decide` — Doctor decision on diagnosis
- `GET /api/v1/patients` — Patient registry
- `GET /api/v1/patients/:id` — Patient profile
- `POST /api/v1/patients` — Create patient
- `GET /api/v1/patients/:id/vitals` — Vitals history
- `POST /api/v1/patients/:id/vitals` — Add vitals entry
- `GET /api/v1/patients/abha/:abhaId` — ABHA ID lookup
- `GET /api/v1/alerts` — Active alerts
- `PUT /api/v1/alerts/:id` — Update alert status
- `GET /api/v1/analytics/accuracy` — Diagnostic accuracy over time
- `GET /api/v1/analytics/agent-disagreement` — Agent disagreement by dept
- `GET /api/v1/analytics/case-volume` — Case volume heatmap data
- `GET /api/v1/analytics/conditions` — Top conditions this month
- `GET /api/v1/prescriptions` — List prescriptions
- `POST /api/v1/prescriptions` — Issue prescription
- `GET /api/v1/prescriptions/:id` — Get prescription
- `GET /api/v1/telemedicine/sessions` — Telemedicine sessions
- `POST /api/v1/telemedicine/sessions` — Schedule session
- `GET /api/v1/operations/beds` — Bed occupancy
- `GET /api/v1/operations/schedule` — OT schedule
- `GET /api/v1/audit` — Audit log
- `GET /api/v1/users` — User management (admin)
- `POST /api/v1/users/invite` — Invite user

## Multi-Agent Pipeline Architecture
The clinical intelligence pipeline consists of 8 specialized agents run in parallel:

1. **NLP Agent** (`agent-nlp`) — Extracts structured clinical entities from free-text notes. Uses GPT-4o with custom system prompt. Output: symptoms, duration, severity, associated features.

2. **Hypothesis Agent** (`agent-hypothesis`) — Generates ranked differential diagnoses from NLP output + vitals. Output: top 5 diagnoses with prior probability.

3. **Lab Agent** (`agent-lab`) — Interprets lab results against reference ranges and diagnosis hypotheses. Flags critical values. Output: supporting/contradicting evidence per diagnosis.

4. **Drug Agent** (`agent-drug`) — Checks current medications for interactions with proposed treatments. Uses NLEM database. Output: interaction severity, alternatives.

5. **Temporal Agent** (`agent-temporal`) — Analyzes symptom progression over time, identifies patterns. Output: temporal reasoning about disease course.

6. **Evidence Agent** (`agent-evidence`) — RAG retrieval from clinical guidelines (WHO, ICMR, Indian clinical protocols) via Pinecone. Output: guideline citations per diagnosis.

7. **Imaging Agent** (`agent-imaging`) — Interprets uploaded imaging reports/images using GPT-4o Vision. Output: radiological findings.

8. **Epidemiological Agent** (`agent-epi`) — Incorporates local disease prevalence, seasonal patterns, geographic factors for rural India. Output: prior probability adjustment.

Agents run in parallel via Promise.allSettled(). Final synthesis via GPT-4o o1 model for inter-agent consensus.

## Database Schema (Supabase PostgreSQL)

### Tables
- `organizations` — Hospital/clinic entities
- `users` — Doctors, nurses, ASHA workers (linked to Clerk)
- `patients` — Patient registry with ABHA ID
- `cases` — Clinical cases
- `case_vitals` — Vitals per case/patient
- `case_lab_results` — Lab results per case
- `case_documents` — Uploaded files (stored in Supabase Storage)
- `case_medications` — Current medication list per case
- `differential_diagnoses` — AI-generated diagnosis candidates
- `agent_outputs` — Raw output from each agent per case
- `prescriptions` — Issued prescriptions
- `prescribed_drugs` — Line items per prescription
- `alerts` — System alerts
- `telemedicine_sessions` — Video consultation records
- `audit_log` — Immutable event log
- `ot_schedules` — Operation theatre bookings
- `bed_assignments` — Ward bed occupancy

### Key Design Decisions
- All tables have `org_id` for multi-tenancy (RLS enforced)
- `audit_log` is insert-only (no UPDATE/DELETE via RLS)
- ABHA integration via NHA Sandbox API
- FHIR R4 export via custom transformer
- Multilingual clinical notes stored as-is; translation on-demand via GPT-4o
