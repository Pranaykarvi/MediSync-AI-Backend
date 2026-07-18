import { getPineconeIndex, isPineconeConfigured } from '../config/pinecone'
import { requireOrganizationId } from '../lib/requireOrganizationId'
import { withResilience } from '../lib/withResilience'
import { embedTexts, getEmbeddingModelName } from './embeddingService'
import { chunkText } from '../lib/textChunker'
import { repository } from '../db/repository'
import { logger } from '../lib/logger'
import { AppError } from '../middleware/errorHandler'
import type { Case } from '../types/case'

export type VaultContentType = 'document' | 'conversation_summary'

export interface VaultSearchResult {
  id: string
  contentType: VaultContentType
  text: string
  score: number
  documentId?: string
  memoryId?: string
  sourceSessionId?: string
  createdAt?: string
}

export interface VaultDocumentStatus {
  documentId: string
  fileName: string
  caseId?: string
  embeddingStatus: 'pending' | 'indexed' | 'failed'
  chunkCount: number
  ocrTextPreview?: string
}

function isCase(value: unknown): value is Case {
  return typeof value === 'object' && value !== null && 'id' in value
}

function caseDocuments(caseData: Case): Case['uploadedDocuments'] {
  const row = caseData as Case & { documents?: Case['uploadedDocuments'] }
  return row.uploadedDocuments ?? row.documents ?? []
}

export async function assertPatientInOrganization(
  patientId: string,
  organizationId: string
): Promise<void> {
  const patientRaw = await repository.getPatientById(patientId, organizationId)
  if (!patientRaw || typeof patientRaw !== 'object') {
    throw new AppError(404, 'Patient not found')
  }
  const row = patientRaw as Record<string, unknown>
  const patientOrg = String(row.organizationId ?? row.organization_id ?? '')
  if (patientOrg && patientOrg !== organizationId) {
    throw new AppError(403, 'Patient does not belong to this organization')
  }
}

export async function indexDocument(params: {
  documentId: string
  organizationId: string
  patientId: string
  caseId?: string
  fileName: string
  fileType: string
  ocrText: string
}): Promise<{ chunkCount: number; status: 'indexed' | 'failed' }> {
  requireOrganizationId(params.organizationId)
  const chunks = chunkText(params.ocrText)
  if (chunks.length === 0) {
    return { chunkCount: 0, status: 'failed' }
  }

  const vectors = await embedTexts(chunks)
  const model = getEmbeddingModelName()
  const index = getPineconeIndex()
  const namespace = params.organizationId

  const records = chunks.map((chunk, chunkIndex) => {
    const vectorId = `doc-${params.documentId}-${chunkIndex}`
    return {
      id: vectorId,
      values: vectors[chunkIndex]!,
      metadata: {
        organizationId: params.organizationId,
        patientId: params.patientId,
        caseId: params.caseId ?? '',
        documentId: params.documentId,
        contentType: 'document',
        documentType: params.fileType,
        fileName: params.fileName,
        chunkIndex,
        createdAt: new Date().toISOString(),
        text: chunk.slice(0, 1000),
      },
    }
  })

  if (index && isPineconeConfigured) {
    const upserted = await withResilience(
      async () => {
        await index.namespace(namespace).upsert(records)
        return true
      },
      { timeoutMs: 10_000, retries: 2, circuitKey: 'pinecone', fallback: false }
    )
    if (!upserted) {
      logger.warn('Pinecone upsert failed — continuing with DB embeddings', {
        documentId: params.documentId,
      })
    }
  } else {
    logger.info('Pinecone not configured — vault vectors stored in DB only', {
      documentId: params.documentId,
      chunks: chunks.length,
    })
  }

  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    try {
      await repository.createDocumentEmbedding({
        uploadedDocumentId: params.documentId,
        organizationId: params.organizationId,
        patientId: params.patientId,
        caseId: params.caseId,
        chunkIndex,
        chunkText: chunks[chunkIndex]!,
        pineconeVectorId: `doc-${params.documentId}-${chunkIndex}`,
        embeddingModel: model,
        embeddingStatus: 'indexed',
      })
    } catch (err) {
      logger.warn('document_embeddings insert failed', {
        documentId: params.documentId,
        chunkIndex,
        error: err instanceof Error ? err.message : String(err),
      })
      throw err
    }
  }

  return { chunkCount: chunks.length, status: 'indexed' }
}

/**
 * Generic embed-and-upsert into the org's Pinecone namespace. Used by the
 * health record service to make longitudinal events retrievable by RAG
 * (e.g. Doctor Line recalling "this patient had dengue 6 months ago").
 * Throws when the org is missing; Pinecone-unavailable is a soft no-op
 * (callers treat indexing as best-effort).
 */
export async function embedAndUpsert(params: {
  id: string
  text: string
  metadata: Record<string, string | number | boolean>
}): Promise<void> {
  const namespace = requireOrganizationId(String(params.metadata.organizationId ?? ''))
  const index = getPineconeIndex()
  if (!index || !isPineconeConfigured) {
    logger.info('Pinecone not configured — skipped vault upsert', { id: params.id })
    return
  }

  const [vector] = await embedTexts([params.text])
  if (!vector) return

  await withResilience(
    async () => {
      await index.namespace(namespace).upsert([
        {
          id: params.id,
          values: vector,
          metadata: { ...params.metadata, text: params.text.slice(0, 1000) },
        },
      ])
      return true
    },
    { timeoutMs: 10_000, retries: 2, circuitKey: 'pinecone', fallback: false }
  )
}

export async function indexPatientDocumentsFromCases(
  patientId: string,
  organizationId: string
): Promise<number> {
  requireOrganizationId(organizationId)
  const cases = (await repository.listCases({ organizationId })).filter(isCase)
  let indexed = 0

  for (const caseData of cases.filter((c) => c.patientId === patientId)) {
    for (const doc of caseDocuments(caseData)) {
      const existing = await repository.listDocumentEmbeddings({
        uploadedDocumentId: doc.id,
        organizationId,
      })
      if (existing.length > 0) continue

      let text = doc.ocrText ?? ''

      // Backfill OCR from stored file when metadata has no text yet
      if (!text.trim()) {
        try {
          const storagePath = (doc as { storagePath?: string }).storagePath
          if (storagePath) {
            const fs = await import('fs/promises')
            const path = await import('path')
            const relative = storagePath.replace(/^local:\/\//, '')
            const localPath = path.join(process.cwd(), relative)
            let buffer: Buffer | null = null
            try {
              buffer = await fs.readFile(localPath)
            } catch {
              const { downloadFromStorage } = await import('./storageService')
              const remote = await downloadFromStorage(storagePath)
              if ('buffer' in remote) buffer = remote.buffer
            }
            if (buffer) {
              const { extractDocumentText } = await import('./ocrService')
              const ocr = await extractDocumentText({
                buffer,
                fileName: doc.fileName,
              })
              text = ocr.text
              if (text.trim()) {
                // Persist OCR text back onto the case document metadata.
                // Use caseDocuments() so the helper resolves whichever field
                // listCases() populates (documents vs uploadedDocuments) —
                // reading caseData.uploadedDocuments directly is always undefined
                // here and would write an empty array, wiping all documents.
                const docs = caseDocuments(caseData).map((d) =>
                  d.id === doc.id
                    ? { ...d, ocrText: text, ocrStatus: 'complete' as const }
                    : d
                )
                await repository.updateCase(
                  caseData.id,
                  { documents: docs },
                  organizationId
                )
              }
            }
          }
        } catch (err) {
          logger.warn('OCR backfill during vault index failed', {
            documentId: doc.id,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      }

      if (!text.trim()) continue

      await indexDocument({
        documentId: doc.id,
        organizationId,
        patientId,
        caseId: caseData.id,
        fileName: doc.fileName,
        fileType: doc.fileType,
        ocrText: text,
      })
      indexed++
    }
  }

  return indexed
}

export async function searchPatientVault(params: {
  organizationId: string
  patientId: string
  query: string
  callerOrganizationId: string
  topK?: number
}): Promise<VaultSearchResult[]> {
  requireOrganizationId(params.callerOrganizationId)
  if (params.organizationId !== params.callerOrganizationId) {
    return []
  }

  await assertPatientInOrganization(params.patientId, params.callerOrganizationId)

  const topK = params.topK ?? 5
  const index = getPineconeIndex()

  if (index && isPineconeConfigured) {
    const [queryVector] = await embedTexts([params.query])
    const response = await withResilience(
      () =>
        index.namespace(params.organizationId).query({
          vector: queryVector!,
          topK,
          filter: {
            patientId: { $eq: params.patientId },
            organizationId: { $eq: params.organizationId },
          },
          includeMetadata: true,
        }),
      { timeoutMs: 10_000, retries: 2, circuitKey: 'pinecone', fallback: null }
    )

    const results = (response?.matches ?? [])
      .filter((match) => {
        const meta = match.metadata as Record<string, unknown> | undefined
        return (
          meta?.patientId === params.patientId &&
          meta?.organizationId === params.organizationId
        )
      })
      .map((match) => {
        const meta = match.metadata as Record<string, unknown>
        return {
          id: String(match.id),
          contentType: (meta.contentType as VaultContentType) ?? 'document',
          text: String(meta.text ?? ''),
          score: match.score ?? 0,
          documentId: meta.documentId ? String(meta.documentId) : undefined,
          memoryId: meta.memoryId ? String(meta.memoryId) : undefined,
          sourceSessionId: meta.sourceSessionId ? String(meta.sourceSessionId) : undefined,
          createdAt: meta.createdAt ? String(meta.createdAt) : undefined,
        }
      })

    if (results.length > 0) return results
  } else {
    logger.warn(
      'VAULT_RETRIEVAL_DEGRADED: Pinecone unavailable — falling back to database substring search (not semantic)',
      { organizationId: params.organizationId, patientId: params.patientId }
    )
  }

  return searchPatientVaultFromDatabase(params)
}

export async function searchPatientVaultWithDbFallback(params: {
  organizationId: string
  patientId: string
  query: string
  callerOrganizationId: string
  topK?: number
}): Promise<VaultSearchResult[]> {
  return searchPatientVault(params)
}

async function searchPatientVaultFromDatabase(params: {
  organizationId: string
  patientId: string
  query: string
  topK?: number
}): Promise<VaultSearchResult[]> {
  const q = params.query.toLowerCase().trim()
  const docChunks = await repository.listDocumentEmbeddings({
    patientId: params.patientId,
    organizationId: params.organizationId,
  })
  const memories = await repository.listPatientConversationMemory({
    patientId: params.patientId,
    organizationId: params.organizationId,
  })

  const results: VaultSearchResult[] = []

  for (const row of docChunks as Array<Record<string, unknown>>) {
    const text = String(row.chunkText ?? '')
    if (!text.toLowerCase().includes(q) && q.length > 2) continue
    results.push({
      id: String(row.pineconeVectorId ?? row.id),
      contentType: 'document',
      text,
      score: text.toLowerCase().includes(q) ? 0.9 : 0.5,
      documentId: String(row.uploadedDocumentId),
      createdAt: String(row.createdAt ?? ''),
    })
  }

  for (const row of memories as Array<Record<string, unknown>>) {
    const text = String(row.summaryText ?? '')
    if (!text.toLowerCase().includes(q) && q.length > 2) continue
    results.push({
      id: String(row.pineconeVectorId ?? row.id),
      contentType: 'conversation_summary',
      text,
      score: text.toLowerCase().includes(q) ? 0.85 : 0.45,
      memoryId: String(row.id),
      sourceSessionId: row.sourceSessionId ? String(row.sourceSessionId) : undefined,
      createdAt: String(row.createdAt ?? ''),
    })
  }

  return results
    .sort((a, b) => b.score - a.score)
    .slice(0, params.topK ?? 5)
}

export async function getPatientVaultOverview(
  patientId: string,
  organizationId: string,
  callerOrganizationId: string
) {
  requireOrganizationId(callerOrganizationId)
  if (organizationId !== callerOrganizationId) {
    throw new AppError(403, 'Organization mismatch')
  }
  await assertPatientInOrganization(patientId, callerOrganizationId)

  const cases = (await repository.listCases({ organizationId })).filter(isCase)
  const patientCases = cases.filter((c) => c.patientId === patientId)
  const embeddings = await repository.listDocumentEmbeddings({
    patientId,
    organizationId,
  })
  const embeddingsByDoc = new Map<string, number>()
  for (const row of embeddings as Array<Record<string, unknown>>) {
    const docId = String(row.uploadedDocumentId)
    embeddingsByDoc.set(docId, (embeddingsByDoc.get(docId) ?? 0) + 1)
  }

  const documents: VaultDocumentStatus[] = []
  for (const caseData of patientCases) {
    for (const doc of caseDocuments(caseData)) {
      const chunkCount = embeddingsByDoc.get(doc.id) ?? 0
      documents.push({
        documentId: doc.id,
        fileName: doc.fileName,
        caseId: caseData.id,
        embeddingStatus: chunkCount > 0 ? 'indexed' : 'pending',
        chunkCount,
        ocrTextPreview: (doc.ocrText ?? '').slice(0, 120) || undefined,
      })
    }
  }

  const memories = await repository.listPatientConversationMemory({
    patientId,
    organizationId,
    limit: 10,
  })

  const memorySummaries = (memories as Array<Record<string, unknown>>).map((m) => ({
    id: String(m.id),
    summaryText: String(m.summaryText),
    keyFacts: m.keyFacts,
    sourceSessionId: m.sourceSessionId ? String(m.sourceSessionId) : undefined,
    createdAt: String(m.createdAt),
  }))

  return { documents, conversationMemories: memorySummaries }
}
