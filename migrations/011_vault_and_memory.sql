-- Feature 5: Document vault embeddings + conversation memory

CREATE TABLE IF NOT EXISTS document_embeddings (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  uploaded_document_id  TEXT NOT NULL,
  organization_id       UUID NOT NULL REFERENCES organizations(id),
  patient_id            UUID REFERENCES patients(id),
  case_id               UUID REFERENCES cases(id),
  chunk_index           INT NOT NULL,
  chunk_text            TEXT NOT NULL,
  pinecone_vector_id    TEXT NOT NULL,
  embedding_model       TEXT NOT NULL DEFAULT 'text-embedding-3-small',
  embedding_status      TEXT NOT NULL DEFAULT 'indexed'
    CHECK (embedding_status IN ('pending', 'indexed', 'failed')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_document_embeddings_patient ON document_embeddings (patient_id);
CREATE INDEX IF NOT EXISTS idx_document_embeddings_org ON document_embeddings (organization_id);
CREATE INDEX IF NOT EXISTS idx_document_embeddings_doc ON document_embeddings (uploaded_document_id);

CREATE TABLE IF NOT EXISTS patient_conversation_memory (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  patient_id          UUID NOT NULL REFERENCES patients(id),
  organization_id     UUID NOT NULL REFERENCES organizations(id),
  source_session_id   UUID REFERENCES voice_sessions(id),
  summary_text        TEXT NOT NULL,
  key_facts           JSONB,
  pinecone_vector_id  TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patient_memory_patient ON patient_conversation_memory (patient_id);
CREATE INDEX IF NOT EXISTS idx_patient_memory_org ON patient_conversation_memory (organization_id);
