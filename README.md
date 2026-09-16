# MediSync AI — Backend

Clinical decision-support REST API for the MediSync AI platform. The service exposes
the multi-agent differential-diagnosis engine (MACS-Dx), the clinical data model
(patients, cases, vitals, labs, prescriptions), voice intake and dictation, hospital
operations, analytics, audit, and multi-tenant organization management.

- Runtime: Node.js 20+, Express 4, TypeScript (strict)
- Data: Supabase (PostgreSQL) for primary storage and object storage; Pinecone for vector search
- LLM: OpenAI GPT-4o-mini for all agent reasoning; `text-embedding-3-small` for embeddings
- Auth: Clerk JWT with organization membership and role-based access control
- Base URL: `http://localhost:8000/api/v1`

---

## Table of Contents

1. [System Context](#1-system-context)
2. [Technology Stack](#2-technology-stack)
3. [Repository Layout](#3-repository-layout)
4. [Layered Architecture](#4-layered-architecture)
5. [Request Lifecycle and Middleware Chain](#5-request-lifecycle-and-middleware-chain)
6. [The MACS-Dx Agent Pipeline](#6-the-macs-dx-agent-pipeline)
7. [Data Model](#7-data-model)
8. [Adaptive Debate Threshold (CRDL)](#8-adaptive-debate-threshold-crdl)
9. [API Surface](#9-api-surface)
10. [Authentication and Authorization](#10-authentication-and-authorization)
11. [Background Jobs](#11-background-jobs)
12. [Voice Subsystem](#12-voice-subsystem)
13. [Observability, Logging, and PHI Redaction](#13-observability-logging-and-phi-redaction)
14. [Configuration and Environment Variables](#14-configuration-and-environment-variables)
15. [Local Development](#15-local-development)
16. [Testing](#16-testing)
17. [Database Migrations](#17-database-migrations)

---

## 1. System Context

The backend sits between the two web clients (the clinician-facing frontend and the
platform-admin portal) and a set of external service providers. Supabase and OpenAI
are mandatory; every other integration degrades gracefully to a rule-based or static
fallback when its credentials are absent.

```mermaid
flowchart TB
    subgraph Clients
        FE["Clinician Frontend (Next.js)"]
        ADMIN["Platform Admin Portal"]
        VOICE["Voice callers (SMS intake links)"]
    end

    subgraph Backend["MediSync AI Backend (Express + TypeScript)"]
        API["REST API /api/v1"]
        AGENTS["MACS-Dx Agent Pipeline"]
        JOBS["node-cron Background Jobs"]
    end

    subgraph Data
        SUPA[("Supabase PostgreSQL + Storage")]
        PINE[("Pinecone Vector Index")]
    end

    subgraph External["External Providers"]
        OAI["OpenAI GPT-4o-mini"]
        CLERK["Clerk (Auth)"]
        RESEND["Resend (Email)"]
        TWILIO["Twilio (SMS / WhatsApp / Voice)"]
        ULTRA["Ultravox (Voice Agent)"]
        IDSP["IDSP (Disease Surveillance)"]
        PUBMED["PubMed (Evidence)"]
        ABDM["ABDM / ABHA (Health Records)"]
    end

    FE --> API
    ADMIN --> API
    VOICE --> API

    API --> AGENTS
    API --> SUPA
    JOBS --> SUPA
    AGENTS --> OAI
    AGENTS --> PINE
    AGENTS --> IDSP
    AGENTS --> PUBMED

    API --> CLERK
    API --> RESEND
    API --> TWILIO
    API --> ULTRA
    API --> ABDM
    API --> PINE
```

Mandatory dependencies: Supabase (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) and
OpenAI (`OPENAI_API_KEY`). In production, the process exits at startup if any are
missing. Optional integrations log a warning and fall back.

---

## 2. Technology Stack

| Concern | Choice | Version |
|---|---|---|
| Language | TypeScript (strict, no `any`) | ^5 |
| Runtime | Node.js | >=20 |
| Package manager | pnpm | 9.15.0 |
| Web framework | Express | ^4.21.2 |
| Database client | @supabase/supabase-js | ^2.49.8 |
| Vector search | @pinecone-database/pinecone | ^6.1.3 |
| LLM SDK | openai | ^4.96.0 |
| Auth | @clerk/express, @clerk/backend | ^1.7.9 / ^1.34.0 |
| Validation | zod | ^3.24.2 |
| Logging | winston | ^3.17.0 |
| Scheduling | node-cron | ^3.0.3 |
| Email | resend | ^4.5.1 |
| Telephony | twilio | ^5.5.2 |
| OCR | tesseract.js, pdf-parse | ^6.0.1 / ^1.1.1 |
| Image processing | sharp | ^0.34.1 |
| File uploads | multer | ^1.4.5-lts.2 |
| Security | helmet, cors, express-rate-limit | ^8.1.0 / ^2.8.5 / ^7.5.0 |
| Testing | vitest, @vitest/coverage-v8 | ^2.0.0 |
| Dev tooling | nodemon, tsx, eslint, typescript-eslint | — |

### Scripts

| Command | Action |
|---|---|
| `pnpm dev` | Run in watch mode (`nodemon --exec tsx src/server.ts`) |
| `pnpm build` | Compile TypeScript to `dist/` (`tsc`) |
| `pnpm start` | Run compiled server (`node dist/server.js`) |
| `pnpm lint` | ESLint over `src/**/*.ts` |
| `pnpm typecheck` | Type-check without emitting (`tsc --noEmit`) |
| `pnpm test` | Run the Vitest suite once (`vitest run`) |
| `pnpm test:watch` | Vitest watch mode |

---

## 3. Repository Layout

```
src/
├── server.ts             # Express app entry point
├── agents/               # MACS-Dx multi-agent engine (orchestrator, registry, blackboard, 8 agents)
├── api/                  # Express routing
│   ├── index.ts          # Root router; mounts every sub-route under /api/v1
│   └── routes/           # 19 route modules (cases, patients, analytics, voice, ...)
├── services/             # Business-logic layer (30 modules); the only callers of the repository
├── db/                   # Data access
│   ├── repository.ts     # IRepository interface
│   ├── supabaseRepository.ts  # Supabase implementation (organization-scoped)
│   └── schema.sql        # Legacy reference schema (migrations are source of truth)
├── config/               # env.ts (Zod-validated), and clients for Supabase, OpenAI, Pinecone, Ultravox
├── middleware/           # auth, orgAuth, tenantContext, routeAccess, errorHandler, rateLimiter, validate
├── types/                # Domain models (agent, case, patient, org, alert, analytics, ...)
├── lib/                  # Cross-cutting helpers (logger, withResilience, labs, fhir, deidentify, ...)
├── jobs/                 # node-cron scheduler and workers
├── voice/                # Ultravox voice-agent runtime, personas, handlers, providers
└── tests/                # Vitest suites (only files under src/tests/** are discovered)
migrations/               # Numbered, idempotent SQL migrations (001 .. 018)
```

---

## 4. Layered Architecture

The codebase enforces a strict dependency direction. HTTP handlers never touch the
database directly; every persistence operation flows through a service and then the
repository, which is the single point where multi-tenant scoping (`organization_id`)
is applied.

```mermaid
flowchart TD
    R["Route handler (src/api/routes)"]
    MW["Middleware chain (auth, RBAC, tenant, validation)"]
    S["Service (src/services)"]
    AG["Agent pipeline (src/agents)"]
    REPO["Repository (IRepository)"]
    SB["supabaseRepository"]
    DB[("Supabase PostgreSQL")]
    EXT["External SDKs (OpenAI, Pinecone, Resend, Twilio, Ultravox)"]

    MW --> R
    R --> S
    S --> AG
    S --> REPO
    AG --> REPO
    AG --> EXT
    S --> EXT
    REPO --> SB
    SB --> DB

    classDef boundary fill:#eef,stroke:#557;
    class REPO,SB boundary;
```

Key rules:

- Routes validate input, enforce role, and delegate. No SQL in routes.
- Services own a single responsibility and compose the repository plus external SDKs.
- The repository is the tenant-isolation boundary: every query filters by `organization_id`.
- The agent pipeline runs outside the HTTP request lifecycle (asynchronous background job).

---

## 5. Request Lifecycle and Middleware Chain

Every authenticated request passes through an ordered middleware pipeline that
verifies identity, resolves the organization membership, attaches tenant context, and
enforces route-level access before the handler executes.

```mermaid
sequenceDiagram
    participant C as Client
    participant H as Helmet / CORS / Rate limiter
    participant A as Clerk auth
    participant M as loadOrganizationMember
    participant T as attachTenantContext
    participant X as requireApiRouteAccess (RBAC)
    participant R as Route handler
    participant S as Service
    participant D as Repository / Supabase

    C->>H: HTTP request + Bearer JWT
    H->>A: security headers, CORS, rate limit passed
    A->>A: verify Clerk session, extract userId / orgId
    A->>M: userId
    M->>D: fetch organization_members row
    D-->>M: member (role, status, organization_id)
    M->>T: member active?
    T->>X: req.tenantOrgId set
    X->>X: route in member allowlist / role permitted?
    X->>R: authorized
    R->>S: call service
    S->>D: organization-scoped query
    D-->>S: rows
    S-->>R: result
    R-->>C: JSON response
```

Error handling is centralized in `middleware/errorHandler.ts`:

- `AppError(statusCode, message, code?)` maps to the declared status and code.
- `ZodError` becomes `400` with the validation issues.
- PostgreSQL unique/foreign-key violations become `409`/`400`.
- Unhandled errors become `500` (verbose only in development).
- `asyncHandler(fn)` wraps async handlers so rejections reach the error middleware.

Rate limiting is applied per class of endpoint: a standard limiter, a stricter
pipeline-trigger limiter, an upload limiter, and a public-endpoint limiter.

---

## 6. The MACS-Dx Agent Pipeline

MACS-Dx (Multi-Agent Clinical reasoning System for Diagnosis) coordinates eight
specialist agents on a shared blackboard. Agents run in dependency order, write their
results to the blackboard, and contribute to a weighted consensus. When the agents
disagree beyond an adaptive threshold, a structured debate round runs before the
consensus is finalized. The orchestrator version is `v2-debate`.

### 6.1 Agents and consensus weights

| Agent | ID | Weight | Depends on | Responsibility |
|---|---|---|---|---|
| NLP | `nlp` | entry | — | Extract symptoms, urgency signals, and history from clinical notes |
| Hypothesis | `hypothesis` | 0.30 | nlp | Generate the ranked differential (ICD-11), adjusted for regional prevalence |
| Lab | `lab` | 0.25 | nlp | Correlate vitals and labs against each hypothesis; emit compatibility scores |
| Evidence | `evidence` | 0.15 | hypothesis | Retrieve supporting literature and guidelines (PubMed, Pinecone) |
| Temporal | `temporal` | 0.10 | nlp | Analyze longitudinal history, progression, and adverse effects |
| Drug | `drug` | 0.08 | hypothesis | Check interactions, contraindications, and NLEM availability |
| Imaging | `imaging` | 0.07 | hypothesis | Analyze uploaded document OCR text and photographs |
| Epidemiological | `epidemiological` | 0.05 | nlp | Adjust priors using regional outbreak data (IDSP) |

Every agent is wrapped in `withResilience` (retry plus circuit breaker) and has a
rule-based fallback so that a single provider failure degrades rather than aborts the
run. Malformed inputs are normalized before agents see them; for example, lab rows
from the intake wizard and OCR are canonicalized by `lib/labs.ts` (`normalizeLabs`)
before the lab agent consumes them.

### 6.2 Dependency graph

```mermaid
flowchart LR
    NLP["nlp"] --> HYP["hypothesis"]
    NLP --> LAB["lab"]
    NLP --> TEMP["temporal"]
    NLP --> EPI["epidemiological"]
    HYP --> EV["evidence"]
    HYP --> DRUG["drug"]
    HYP --> IMG["imaging"]
    HYP --> CONS["Weighted Consensus"]
    LAB --> CONS
    EV --> CONS
    TEMP --> CONS
    DRUG --> CONS
    IMG --> CONS
    EPI --> CONS
```

### 6.3 Pipeline lifecycle

The pipeline is triggered asynchronously and polled by the client. It never blocks the
HTTP request that starts it.

```mermaid
flowchart TD
    T["POST /cases/:id/pipeline/trigger (doctor role)"] --> Q["Enqueue async job"]
    Q --> BC["buildContext(case): patient, vitals, normalized labs, docs, history"]
    BC --> RUN["runRegistryPipeline: execute agents in dependency order"]
    RUN --> BB[("Blackboard: agent:nlp, agent:hypothesis, ...")]
    BB --> CF["detectConflicts: hypothesis vs lab, temporal adverse effects"]
    CF --> RDS{"RDS > org threshold?"}
    RDS -- yes --> DEB["runDebatesForConflicts: re-run conflicting agents"]
    RDS -- no --> CONS
    DEB --> CONS["buildConsensusDifferential: weight agent scores"]
    CONS --> AGREE["computeAgreement: inter-agent agreement [0.4, 1]"]
    AGREE --> PERSIST["Persist agent_outputs, differential, risk_scores, pipeline_status"]
    PERSIST --> SAVE["saveRDSAndRecalibrate: store RDS, maybe recalibrate threshold"]
    SAVE --> DONE["pipeline_status = complete"]

    POLL["GET /cases/:id/pipeline-status"] -. polls .-> DONE
```

Persisted outputs (all on the `cases` row as JSONB unless noted):

- `agent_outputs` — array of `{ agentId, status, confidence, summary, rawOutput, sourcesUsed, durationMs }`
- `differential` — ranked `DiagnosisCandidate` list with consensus score, evidence, contradictions, drug warnings, recommended tests, and doctor decision
- `risk_scores` — `{ deterioration24h, readmission30d, icuEscalation }`
- `agent_conflicts` — detected conflicts and their resolution
- `rds_score`, `debate_triggered`, `threshold_used`, `agents_completed` — CRDL telemetry (columns)
- `pipeline_status` — `idle | running | complete | error`
- A `pipeline_runs` record captures the orchestrator version and blackboard trace for audit.

### 6.4 Agent execution and graceful degradation

```mermaid
sequenceDiagram
    participant O as Orchestrator
    participant Reg as Registry (executeAgent)
    participant Ag as Agent.run
    participant LLM as OpenAI
    participant BB as Blackboard

    O->>Reg: executeAgent(definition, board)
    Reg->>Ag: run(board) within timeout
    Ag->>LLM: callLLMJson(system, payload)
    alt LLM available
        LLM-->>Ag: JSON result
    else LLM fails
        LLM-->>Ag: null -> rule-based fallback
    end
    Ag-->>Reg: AgentResult (complete or skipped)
    alt agent throws
        Reg->>Reg: log err.stack (code frames only, PHI-safe)
        Reg->>BB: write fallback result
    else agent returns
        Reg->>BB: write agent:<id>
    end
```

Agents that produce no usable signal (for example the lab agent with no lab data)
return a deliberate skip that is excluded from consensus rather than a fabricated
confidence.

---

## 7. Data Model

Supabase PostgreSQL is the primary store. Case sub-entities (vitals, labs, agent
outputs, differential, notes, risk scores, conflicts) are stored as JSONB arrays on
the `cases` row so a full case loads in a single round trip. Normalized tables exist
in parallel for reporting and future schema evolution.

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ USERS : "has"
    ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : "has"
    ORGANIZATIONS ||--o{ PATIENTS : "owns"
    ORGANIZATIONS ||--o{ CASES : "owns"
    PATIENTS ||--o{ CASES : "subject of"
    CASES ||--o{ ALERTS : "raises"
    CASES ||--o{ PIPELINE_RUNS : "records"
    PATIENTS ||--o{ PRESCRIPTIONS : "receives"
    PATIENTS ||--o{ HEALTH_RECORD_EVENTS : "timeline"
    ORGANIZATIONS ||--o{ AUDIT_LOG : "immutable trail"

    ORGANIZATIONS {
        uuid id
        text name
        text tier
        float rds_threshold
        float rds_threshold_target_flag_rate
        int rds_threshold_n_cases
    }
    USERS {
        uuid id
        text clerk_user_id
        text email
        text role
        text organization_id
    }
    PATIENTS {
        uuid id
        text abha_id
        text name
        date dob
        text gender
        text organization_id
    }
    CASES {
        uuid id
        uuid patient_id
        text status
        text triage_level
        text pipeline_status
        float rds_score
        bool debate_triggered
        jsonb vitals
        jsonb lab_results
        jsonb agent_outputs
        jsonb differential
        jsonb risk_scores
        text organization_id
    }
    ALERTS {
        uuid id
        text severity
        text status
        uuid case_id
    }
    PRESCRIPTIONS {
        uuid id
        uuid patient_id
        date follow_up_date
        bool follow_up_notified
    }
    AUDIT_LOG {
        uuid id
        text actor_id
        text action_type
        text organization_id
        timestamptz created_at
    }
```

Additional operational tables include `beds`, `ot_schedule`, `pharmacy_inventory`,
`telemedicine_sessions`, `demo_requests`, `voice_sessions`, and
`patient_conversation_memory`. Document embeddings live in Pinecone, not Supabase. The
`audit_log` is immutable: UPDATE and DELETE were revoked in migration 007.

---

## 8. Adaptive Debate Threshold (CRDL)

The Clinical Reasoning Divergence Layer replaces a single hardcoded debate threshold
with a per-organization value that self-calibrates from observed reasoning divergence.
Every case computes a Reasoning Divergence Score (RDS) in `[0, 1]`; when the RDS
exceeds the organization threshold, the debate round is triggered.

```mermaid
flowchart TD
    P["Pipeline computes RDS for case"] --> CMP{"RDS > org.rds_threshold?"}
    CMP -- yes --> DEBATE["Trigger debate round"]
    CMP -- no --> SKIP["Skip debate"]
    DEBATE --> STORE
    SKIP --> STORE["Store rds_score, debate_triggered, threshold_used"]
    STORE --> COUNT{"n_cases reached recalibration window (50)?"}
    COUNT -- yes --> RECAL["Compute (1 - target_flag_rate) percentile of recent RDS"]
    RECAL --> CLAMP["Clamp to [0.20, 0.95] and persist as new threshold"]
    COUNT -- no --> END["Done"]
    CLAMP --> END
```

Relevant columns (migration 018) live on `organizations`: `rds_threshold`
(default 0.35), `rds_threshold_calibrated_at`, `rds_threshold_n_cases`, and
`rds_threshold_target_flag_rate` (default 0.10, meaning a target of roughly 10 percent
of cases triggering a debate). The `org_rds_stats` view exposes per-organization RDS
aggregates for the admin dashboard. The service `crdlThresholdService.ts` owns the
threshold read, the `shouldTriggerDebate` decision, and the recalibration logic; the
methodology is validated in the research repository.

---

## 9. API Surface

All endpoints are mounted under `/api/v1`. Every route requires a Clerk JWT and active
organization membership except `/health`, `/public/*`, and the signed
`/voice/webhook/ultravox` webhook.

```mermaid
flowchart LR
    ROOT["/api/v1"] --> PUB["/public/*"]
    ROOT --> PLAT["/platform/*"]
    ROOT --> ORG["/org/*"]
    ROOT --> CASES["/cases/*"]
    ROOT --> PAT["/patients/*"]
    ROOT --> AL["/alerts/*"]
    ROOT --> AN["/analytics/*"]
    ROOT --> AUD["/audit"]
    ROOT --> RX["/prescriptions/*"]
    ROOT --> OPS["/operations/*"]
    ROOT --> REC["/reception/*"]
    ROOT --> USR["/users/*"]
    ROOT --> VO["/voice/*"]
    ROOT --> TM["/telemedicine/*"]
    ROOT --> CH["/community-health/*"]
    ROOT --> RES["/research/*"]
```

### Representative endpoints

| Domain | Method and path | Purpose |
|---|---|---|
| Health | `GET /health` | Liveness and version (no auth) |
| Public | `POST /public/demo-requests` | Lead capture (honeypot + rate limit) |
| Public voice | `GET /public/voice/sessions/:token/join-url` | Resolve Ultravox join URL for an intake link |
| Platform | `PATCH /platform/demo-requests/:id/approve` | Approve a demo request and provision an org |
| Platform | `GET /platform/organizations` | List organizations with member counts |
| Org | `GET /org/members`, `POST /org/members` | List and invite organization members |
| Org | `GET /org/rds-threshold`, `PATCH /org/rds-threshold` | Read and set the CRDL target flag rate |
| Cases | `GET /cases`, `POST /cases`, `GET /cases/:id` | Case CRUD |
| Cases | `POST /cases/:id/pipeline/trigger` | Start the agent pipeline (doctor role, rate-limited) |
| Cases | `GET /cases/:id/pipeline-status` | Poll pipeline and per-agent progress |
| Cases | `POST /cases/:id/documents/upload` | Upload PDF/image documents |
| Cases | `POST /cases/:id/document-ocr/:docId` | Trigger OCR extraction |
| Cases | `PATCH /cases/:id/diagnosis/:diagnosisId` | Record the doctor decision on a candidate |
| Patients | `GET /patients`, `POST /patients`, `POST /patients/abha-lookup` | Registry and ABHA lookup |
| Patients | `GET /patients/:id/timeline` | FHIR event timeline |
| Alerts | `GET /alerts`, `GET /alerts/unread-count`, `PUT /alerts/:id` | Critical alert lifecycle |
| Analytics | `GET /analytics/summary`, `/accuracy`, `/calibration`, `/case-volume`, `/conditions`, `/agent-disagreement` | Dashboards |
| Audit | `GET /audit` | Query the audit trail (hospital admin) |
| Prescriptions | `GET /prescriptions`, `POST /prescriptions` | Prescription CRUD and follow-ups |
| Operations | `/operations/beds`, `/operations/ot-schedule`, `/operations/pharmacy` | Beds, theatres, pharmacy inventory |
| Reception | `GET /reception/queue`, `PATCH /reception/queue/:id/assign` | Triage queue and doctor assignment |
| Voice | `GET /voice/sessions`, `POST /voice/sessions`, `POST /voice/sessions/:id/turn` | Voice session lifecycle |
| Telemedicine | `GET /telemedicine/sessions`, `POST /telemedicine/sessions` | Remote consultation booking |
| Community health | `GET /community-health/dashboard`, `POST /community-health/visits` | CHW field work |
| Research | `POST /research/exports`, `GET /research/exports/:id/download` | De-identified CSV exports |

---

## 10. Authentication and Authorization

Identity is established by Clerk; authorization is a two-part check: organization
membership and route-level role permission. In development, a Clerk-free bypass is
available via an `x-dev-user-id` header when `NODE_ENV=development`.

```mermaid
flowchart TD
    REQ["Incoming request"] --> JWT{"Valid Clerk JWT?"}
    JWT -- no --> DEV{"Dev bypass enabled?"}
    DEV -- no --> R401["401 Unauthorized"]
    DEV -- yes --> MEM
    JWT -- yes --> MEM["Load organization_members by clerk_user_id"]
    MEM --> ACT{"Member active?"}
    ACT -- no --> R403a["403 Forbidden"]
    ACT -- yes --> TEN["Attach req.tenantOrgId"]
    TEN --> ROLE{"Role permitted for this route?"}
    ROLE -- no --> R403b["403 Forbidden"]
    ROLE -- yes --> H["Route handler executes"]
```

Roles: `hospital_admin`, `doctor`, `nurse`, `front_desk`, `community_health_worker`,
`researcher`. Route handlers declare required roles (for example
`requireRole('doctor', 'hospital_admin')`). Every mutation on a case or patient is
written to the immutable `audit_log` via `auditService`. Tenant isolation is enforced
at the repository layer: no query omits `organization_id`.

---

## 11. Background Jobs

`jobs/scheduler.ts` registers node-cron jobs that run independently of HTTP traffic.

```mermaid
flowchart LR
    CRON["node-cron scheduler"] --> PTG["Pipeline timeout guard: mark stalled runs as error"]
    CRON --> ALT["Alert escalation: promote unreviewed critical alerts"]
    CRON --> FU["Prescription follow-up reminders (email / SMS)"]
    CRON --> IDSP["IDSP outbreak-data refresh (cached priors)"]
    CRON --> SNAP["Periodic analytics snapshots"]
```

The pipeline worker (`jobs/pipelineWorker.ts`) is a thin re-export of the
orchestrator's `runPipeline`, invoked when a case pipeline is triggered.

---

## 12. Voice Subsystem

The voice subsystem integrates Ultravox for real-time conversational agents. It
supports four personas, each with an isolated system prompt and tool set. Patient
intake runs over public, token-scoped links delivered by SMS; doctor dictation and
the doctor line run authenticated with case context injected into the prompt.

```mermaid
flowchart TD
    LINK["SMS intake link (token)"] --> JOIN["GET /public/voice/sessions/:token/join-url"]
    JOIN --> UV["Ultravox call"]
    UV --> WH["POST /voice/webhook/ultravox (signed)"]
    WH --> RT["voice runtime: dispatch tool calls"]
    RT --> TOOLS["Handlers: clinical extraction, referral creation, appointment"]
    UV --> TRANS["Transcript persisted to voice_sessions"]
    TRANS --> INTAKE["intakeProcessingService: summarize into a clinical note"]
    INTAKE --> CASE["Attach summary to case / patient"]
```

Personas: `patient_intake`, `doctor_dictation`, `appointment_taker`, `doctor_line`.
Persona isolation and patient-data privacy are covered by dedicated Vitest suites.

---

## 13. Observability, Logging, and PHI Redaction

Structured logging uses Winston (`lib/logger.ts`). Console output is colorized in
development and JSON in production; errors are written to `error.log` and, in
production, all levels to `combined.log`.

Protected health information is never logged. A redaction layer replaces patient
names, ABHA identifiers, clinical notes, and diagnosis fields with `[REDACTED]` before
any log line is emitted. Diagnostic logging in the agent runner records only the
`agentId` and the error stack (code frames), which contain no patient data.

---

## 14. Configuration and Environment Variables

Configuration is validated with Zod in `config/env.ts`. The tables below group the
variables by concern. Values marked required cause a startup failure in production if
absent.

### Server

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | 8000 | Express listen port |
| `NODE_ENV` | development | `development` \| `production` \| `test` |
| `CORS_ORIGIN` | localhost:3000..3003 | Comma-separated allowed origins |
| `ORG_ID` | org-default | Default organization id for development |

### Supabase (required)

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | PostgreSQL project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Service-role key (bypasses RLS) |
| `SUPABASE_ANON_KEY` | Public key (fallback) |
| `SUPABASE_STORAGE_BUCKET` | Document bucket (default `medisync-documents`) |

### OpenAI (required)

| Variable | Default | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | — | LLM API key |
| `OPENAI_MODEL` | gpt-4o-mini | Model used by all agents |
| `OPENAI_EMBEDDING_MODEL` | text-embedding-3-small | Embeddings for vault search |

### Optional integrations

| Group | Variables | Fallback when unset |
|---|---|---|
| Pinecone | `PINECONE_API_KEY`, `PINECONE_INDEX_NAME`, `PINECONE_ENVIRONMENT` | Vault / evidence search disabled |
| Clerk | `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY` | Development auth bypass |
| Email | `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Email notifications skipped |
| Telephony | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `TWILIO_WHATSAPP_FROM`, `TWILIO_VOICE_NUMBER` | SMS / WhatsApp / voice skipped |
| Voice | `ULTRAVOX_API_KEY`, `ULTRAVOX_VOICE_*`, `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID_*` | Voice personas disabled |
| Surveillance | `IDSP_API_URL`, `IDSP_API_KEY` | Static outbreak priors |
| Evidence | `PUBMED_API_KEY`, `PUBMED_BASE_URL` | Reduced evidence retrieval |
| Health records | `ABDM_CLIENT_ID`, `ABDM_CLIENT_SECRET`, `ABDM_BASE_URL` | ABHA linkage disabled |

### Pipeline and rate limiting

| Variable | Default | Purpose |
|---|---|---|
| `PIPELINE_TIMEOUT_MS` | 60000 | Maximum pipeline duration |
| `PIPELINE_MAX_RETRIES` | 2 | Per-agent retry count |
| `RATE_LIMIT_WINDOW_MS` | 900000 | Rate-limit window (15 minutes) |
| `RATE_LIMIT_MAX_REQUESTS` | 100 | Requests per window |
| `APP_LOGIN_URL` | localhost:3000/sign-in | Onboarding redirect |
| `TEMP_PASSWORD_EXPIRY_DAYS` | 7 | Temporary password validity |
| `DEIDENTIFY_SALT` | medisync-dev-salt | Salt for research-export hashing |

---

## 15. Local Development

Prerequisites: Node.js 20+, pnpm 9.15+, a Supabase project, and an OpenAI API key.

```bash
pnpm install

# Create .env from the example and fill in the required keys
cp .env.example .env

# Apply migrations: run migrations/001..018 in the Supabase SQL editor
#   (see migrations/README.md)

pnpm dev          # start on http://localhost:8000
```

Verify the service:

```bash
curl http://localhost:8000/api/v1/health
```

The server exits at startup if `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, or
`OPENAI_API_KEY` are missing. There is no in-memory or seed fallback for the database.

---

## 16. Testing

Tests run on Vitest. The configuration (`vitest.config.ts`) discovers only files under
`src/tests/**/*.test.ts`.

```bash
pnpm test          # run once
pnpm test:watch    # watch mode
pnpm typecheck     # strict type-check
```

Coverage spans orchestration and agent wiring, agent fallback behavior, the lab
normalizer and lab agent, the CRDL threshold service, RBAC, tenant isolation,
repository scoping, the voice runtime and safety, health records, and post-call intake
processing. Tests mock `config/env`, the repository, and provider SDKs so no network or
database access occurs.

---

## 17. Database Migrations

Migrations are numbered, idempotent SQL files under `migrations/`. They are the source
of truth for the schema (`src/db/schema.sql` is a legacy reference only). Apply them in
order in the Supabase SQL editor. Notable milestones:

- `007` makes the `audit_log` immutable (revokes UPDATE and DELETE).
- `018` introduces the adaptive RDS threshold columns on `organizations` and `cases`,
  plus the `org_rds_stats` view.

All `CREATE TABLE` and `CREATE INDEX` statements are guarded with `IF NOT EXISTS`, and
`ALTER` statements are guarded so migrations can be re-applied safely.
