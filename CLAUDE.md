# MediSync AI Backend

## What this is
Express/TypeScript REST API for MediSync AI clinical intelligence platform.
Frontend: Next.js 15 at http://localhost:3000
Backend: This app at http://localhost:8000/api/v1

## Stack
- Node.js 20+, Express 5, TypeScript strict
- Supabase (PostgreSQL) for primary database + file storage
- Pinecone for vector embeddings (clinical knowledge base)
- OpenAI GPT-4o-mini for all LLM calls
- Clerk for JWT authentication
- Resend for email, Twilio for SMS/WhatsApp
- Tesseract.js + pdf-parse for OCR
- Winston for structured logging

## Key architecture decisions
- All routes: /api/v1/[resource]
- Auth: Clerk JWT verified on every /api/v1/* route except /health
- All DB operations go through service layer (never direct Supabase calls in routes)
- Agent pipeline runs as a background job, not in the HTTP request lifecycle
- All mutations write to audit_log table automatically via auditService
- No any types. Strict TypeScript throughout.

## Agent pipeline
8 specialized agents coordinated by orchestrator.ts
Pipeline triggered async after case creation
Status polled by frontend via GET /api/v1/cases/:id/pipeline-status
Each agent writes its output to agent_outputs table on completion

## Database
Supabase PostgreSQL — REQUIRED. The server exits at startup if SUPABASE_URL /
SUPABASE_SERVICE_ROLE_KEY are missing. There is no in-memory or seed fallback.
Migrations: run the numbered SQL files in migrations/ in the Supabase SQL editor
(see migrations/README.md). src/db/schema.sql is the legacy reference schema.
All queries go through src/db/supabaseRepository.ts (implements IRepository from
src/db/repository.ts) via @supabase/supabase-js with the service-role key.
Row Level Security disabled on backend (service role bypasses it).
Case sub-entities (vitals, labs, agent outputs, differential, notes) are JSONB
columns on the cases row. Analytics are live SQL aggregates via RPC functions
defined in migrations/006.

## Sensitive data
Never log patient names, ABHA IDs, or diagnosis details.
All PHI in logs replaced with [REDACTED].
