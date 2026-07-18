import { randomUUID } from 'crypto'
import { callLLMJson } from '../agents/helpers'
import { getPineconeIndex, isPineconeConfigured } from '../config/pinecone'
import { repository } from '../db/repository'
import { logger } from '../lib/logger'
import { embedText } from './embeddingService'
import { searchPatientVaultWithDbFallback } from './vaultService'
import type { VoiceSessionRecord } from '../voice/types'

export interface ConversationMemoryRecord {
  id: string
  patientId: string
  organizationId: string
  sourceSessionId?: string
  summaryText: string
  keyFacts: Record<string, unknown>
  createdAt: string
}

export async function summarizeVoiceSession(
  session: VoiceSessionRecord
): Promise<{ summaryText: string; keyFacts: Record<string, unknown> } | null> {
  if (session.transcript.length === 0) return null

  const transcriptText = session.transcript
    .map((e) => `${e.speaker}: ${e.text}`)
    .join('\n')

  const llm = await callLLMJson(
    'Summarize this clinical voice session for future context. Return JSON: { "summary_text": "2-4 sentences", "key_facts": { "symptoms": [], "concerns": [], "follow_ups": [], "medications_mentioned": [] } }. Do NOT diagnose.',
    transcriptText
  )

  if (llm?.summary_text && typeof llm.summary_text === 'string') {
    return {
      summaryText: llm.summary_text,
      keyFacts: (llm.key_facts as Record<string, unknown>) ?? {},
    }
  }

  const userLines = session.transcript.filter((t) => t.speaker === 'user').map((t) => t.text)
  return {
    summaryText: `Patient discussed: ${userLines.slice(0, 3).join('; ')}`.slice(0, 500),
    keyFacts: { symptoms: userLines.slice(0, 5) },
  }
}

export async function persistConversationMemory(
  session: VoiceSessionRecord
): Promise<ConversationMemoryRecord | null> {
  if (!session.patientId || !session.organizationId) return null
  if (session.transcript.length === 0) return null

  const existing = await repository.listPatientConversationMemory({
    sourceSessionId: session.id,
    organizationId: session.organizationId,
  })
  if (existing.length > 0) return null

  const summary = await summarizeVoiceSession(session)
  if (!summary) return null

  const memoryId = randomUUID()
  const vectorId = `mem-${memoryId}`
  const index = getPineconeIndex()

  if (index && isPineconeConfigured) {
    const values = await embedText(summary.summaryText)
    await index.namespace(session.organizationId).upsert([
      {
        id: vectorId,
        values,
        metadata: {
          organizationId: session.organizationId,
          patientId: session.patientId,
          contentType: 'conversation_summary',
          memoryId,
          sourceSessionId: session.id,
          text: summary.summaryText.slice(0, 1000),
          createdAt: new Date().toISOString(),
        },
      },
    ])
  } else {
    logger.warn('Pinecone not configured — memory stored in DB only', { sessionId: session.id })
  }

  const row = await repository.createPatientConversationMemory({
    id: memoryId,
    patientId: session.patientId,
    organizationId: session.organizationId,
    sourceSessionId: session.id,
    summaryText: summary.summaryText,
    keyFacts: summary.keyFacts,
    pineconeVectorId: vectorId,
  })

  return row as ConversationMemoryRecord
}

export async function loadMemoryContextForSession(params: {
  patientId: string
  organizationId: string
  openingUtterance?: string
}): Promise<string> {
  const memories = await repository.listPatientConversationMemory({
    patientId: params.patientId,
    organizationId: params.organizationId,
    limit: 10,
  })

  if (memories.length === 0) return ''

  const rows = memories as Array<Record<string, unknown>>
  const mostRecent = rows[0]

  let relevant: Array<Record<string, unknown>> = []
  if (params.openingUtterance?.trim()) {
    const hits = await searchPatientVaultWithDbFallback({
      organizationId: params.organizationId,
      patientId: params.patientId,
      query: params.openingUtterance,
      callerOrganizationId: params.organizationId,
      topK: 3,
    })
    relevant = hits
      .filter((h) => h.contentType === 'conversation_summary')
      .map((h) => ({ summaryText: h.text, id: h.memoryId }))
  }

  const blocks: string[] = []
  if (mostRecent) {
    blocks.push(`Most recent visit summary: ${String(mostRecent.summaryText)}`)
  }
  for (const mem of relevant) {
    blocks.push(`Relevant prior context: ${String(mem.summaryText ?? mem.text)}`)
  }

  return blocks.length > 0
    ? `\n\nPrior patient context (summarized, not raw transcripts):\n${blocks.join('\n')}`
    : ''
}

export async function finalizeVoiceSessionMemory(sessionId: string): Promise<void> {
  const row = await repository.getVoiceSessionByIdSystem(sessionId)
  if (!row) return

  const r = row as Record<string, unknown>
  const status = String(r.status ?? '')
  if (!['completed', 'escalated'].includes(status)) return

  const session: VoiceSessionRecord = {
    id: sessionId,
    persona: r.persona as VoiceSessionRecord['persona'],
    channel: r.channel as VoiceSessionRecord['channel'],
    organizationId: r.organizationId ? String(r.organizationId) : undefined,
    patientId: r.patientId ? String(r.patientId) : undefined,
    caseId: r.caseId ? String(r.caseId) : undefined,
    transcript: (r.transcript as VoiceSessionRecord['transcript']) ?? [],
    metadata: (r.metadata as Record<string, unknown>) ?? {},
    status: status as VoiceSessionRecord['status'],
    startedAt: String(r.startedAt ?? new Date().toISOString()),
    endedAt: r.endedAt ? String(r.endedAt) : undefined,
  }

  await persistConversationMemory(session)
}
