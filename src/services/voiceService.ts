import { randomUUID } from 'crypto'
import { repository } from '../db/repository'
import { AppError } from '../middleware/errorHandler'
import { env } from '../config/env'
import { logger } from '../lib/logger'
import { voiceAgentRuntime } from '../voice/runtime'
import { getPersonaConfig } from '../voice/personas'
import { normalizeVoiceLanguage } from '../voice/languages'
import { ultravoxProvider } from '../voice/providers/ultravoxProvider'
import * as caseService from './caseService'
import { finalizeVoiceSessionMemory, loadMemoryContextForSession } from './memoryService'
import type {
  SessionContext,
  TranscriptChunk,
  VoicePersonaId,
  VoiceSessionRecord,
} from '../voice/types'

function rowToSession(row: Record<string, unknown>): VoiceSessionRecord {
  return {
    id: String(row.id),
    accessToken: row.accessToken ? String(row.accessToken) : undefined,
    persona: row.persona as VoicePersonaId,
    channel: row.channel as VoiceSessionRecord['channel'],
    organizationId: row.organizationId ? String(row.organizationId) : undefined,
    patientId: row.patientId ? String(row.patientId) : undefined,
    caseId: row.caseId ? String(row.caseId) : undefined,
    transcript: (row.transcript as VoiceSessionRecord['transcript']) ?? [],
    draftNotes: row.draftNotes ? String(row.draftNotes) : undefined,
    structuredIntake: row.structuredIntake as Record<string, unknown> | undefined,
    metadata: (row.metadata as Record<string, unknown>) ?? {},
    status: row.status as VoiceSessionRecord['status'],
    escalationReason: row.escalationReason ? String(row.escalationReason) : undefined,
    startedAt: String(row.startedAt),
    endedAt: row.endedAt ? String(row.endedAt) : undefined,
  }
}

export async function createVoiceSession(params: {
  persona: VoicePersonaId
  channel?: VoiceSessionRecord['channel']
  organizationId?: string
  patientId?: string
  caseId?: string
  actorId?: string
  language?: string
}): Promise<VoiceSessionRecord> {
  const persona = getPersonaConfig(params.persona)
  const sessionId = randomUUID()
  const ctx: SessionContext = {
    sessionId,
    organizationId: params.organizationId ?? env.ORG_ID,
    patientId: params.patientId,
    caseId: params.caseId,
    actorId: params.actorId,
    language: normalizeVoiceLanguage(params.language),
    channel: params.channel ?? persona.channel,
  }

  const draft = voiceAgentRuntime.startSession(params.persona, ctx)

  let memoryContext = ''
  if (params.patientId && ctx.organizationId) {
    memoryContext = await loadMemoryContextForSession({
      patientId: params.patientId,
      organizationId: ctx.organizationId,
    })
  }

  const callSession = await ultravoxProvider.createCall(persona, ctx)

  const row = await repository.createVoiceSession({
    ...draft,
    channel: ctx.channel,
    organizationId: ctx.organizationId,
    metadata: {
      language: ctx.language,
      memoryContext,
      ultravoxCallId: callSession.callId,
      ultravoxJoinUrl: callSession.joinUrl,
      voiceProvider: callSession.provider,
    },
  })
  return rowToSession(row as Record<string, unknown>)
}

export async function getVoiceSession(id: string, organizationId?: string): Promise<VoiceSessionRecord> {
  const row = await repository.getVoiceSessionById(id, organizationId)
  if (!row) throw new AppError(404, 'Voice session not found')
  return rowToSession(row as Record<string, unknown>)
}

export async function getVoiceSessionByToken(token: string): Promise<VoiceSessionRecord> {
  const row = await repository.getVoiceSessionByToken(token)
  if (!row) throw new AppError(404, 'Voice session not found')
  return rowToSession(row as Record<string, unknown>)
}

export async function listVoiceSessions(filters?: {
  organizationId?: string
  persona?: VoicePersonaId
  status?: string
}) {
  const rows = await repository.listVoiceSessions(filters)
  return rows.map((r) => rowToSession(r as Record<string, unknown>))
}

export async function processVoiceTurn(
  sessionId: string,
  chunk: TranscriptChunk,
  ctxOverrides?: Partial<SessionContext>
) {
  const session = await getVoiceSession(sessionId)
  if (session.status !== 'in_progress') {
    throw new AppError(409, 'Voice session is not active')
  }

  const persona = getPersonaConfig(session.persona)
  const ctx: SessionContext = {
    sessionId,
    organizationId: session.organizationId,
    patientId: session.patientId,
    caseId: session.caseId,
    actorId: ctxOverrides?.actorId,
    language: normalizeVoiceLanguage(chunk.language ?? ctxOverrides?.language),
    channel: session.channel,
  }

  const { turn, session: updated } = await voiceAgentRuntime.onTranscriptChunk(
    persona,
    session,
    chunk,
    ctx
  )

  let finalSession = updated
  if (session.persona === 'doctor_dictation' && chunk.speaker === 'user' && chunk.text.trim()) {
    const { executeVoiceTool } = await import('../voice/toolHandlers')
    const { sessionPatch } = await executeVoiceTool(
      'doctor_dictation',
      'appendClinicalNoteDraft',
      { content: chunk.text.trim() },
      ctx,
      updated
    )
    if (sessionPatch?.draftNotes) {
      finalSession = { ...finalSession, ...sessionPatch }
    }
  }

  await repository.updateVoiceSession(sessionId, {
    transcript: finalSession.transcript,
    draftNotes: finalSession.draftNotes,
    structuredIntake: finalSession.structuredIntake,
    caseId: finalSession.caseId,
    status: finalSession.status,
    escalationReason: finalSession.escalationReason,
    endedAt: finalSession.endedAt,
  })

  if (turn.escalated) {
    await createEscalationAlert(session, turn.escalationReason ?? 'Critical symptom')
    await finalizeVoiceSessionMemory(sessionId)
  } else if (finalSession.status === 'completed') {
    await finalizeVoiceSessionMemory(sessionId)
  }

  return { turn, session: finalSession }
}

async function createEscalationAlert(session: VoiceSessionRecord, reason: string) {
  await repository.createAlert({
    caseId: session.caseId,
    patientId: session.patientId,
    patientName: 'Voice session patient',
    type: 'voice_escalation',
    severity: 'critical',
    message: 'Voice intake safety escalation',
    detail: reason,
    triggeredBy: 'voice',
    status: 'active',
    triggeredAt: new Date().toISOString(),
    organizationId: session.organizationId,
  })
}

export async function confirmDictationDraft(
  sessionId: string,
  actorId: string,
  authorName = 'Clinician',
  organizationId?: string
) {
  const session = await getVoiceSession(sessionId, organizationId)
  if (session.persona !== 'doctor_dictation') {
    throw new AppError(400, 'Only doctor dictation sessions support draft confirmation')
  }
  if (!session.caseId) {
    throw new AppError(400, 'No case linked to dictation session')
  }
  const draft = session.draftNotes?.trim()
  if (!draft) {
    throw new AppError(400, 'No draft note to confirm')
  }

  const note = await caseService.addCaseNote(
    session.caseId,
    draft,
    authorName,
    actorId,
    organizationId ?? session.organizationId
  )
  await repository.updateVoiceSession(sessionId, {
    draftNotes: null,
    status: 'completed',
    endedAt: new Date().toISOString(),
  })

  await finalizeVoiceSessionMemory(sessionId)

  return { note, sessionId }
}

export async function createPatientIntakeLink(params: {
  patientId: string
  organizationId?: string
  phone?: string
  language?: string
}) {
  const session = await createVoiceSession({
    persona: 'patient_intake',
    channel: 'web_session',
    patientId: params.patientId,
    organizationId: params.organizationId,
    language: params.language,
  })

  const baseUrl = env.APP_LOGIN_URL.replace(/\/sign-in\/?$/, '')
  const intakeUrl = `${baseUrl}/voice/intake/${session.accessToken}`

  if (params.phone) {
    const { sendPatientIntakeLink } = await import('./notificationService')
    await sendPatientIntakeLink(params.phone, intakeUrl, params.language)
  }

  return { sessionId: session.id, token: session.accessToken, intakeUrl }
}

export async function processUltravoxTranscript(
  sessionId: string,
  text: string,
  speaker: 'user' | 'assistant' = 'user'
) {
  try {
    const session = await getVoiceSession(sessionId)
    const interrupt = voiceAgentRuntime.checkSafetyInterrupt(
      { text, speaker },
      session.channel
    )

    if (interrupt && speaker === 'user') {
      await repository.updateVoiceSession(sessionId, {
        status: 'escalated',
        escalationReason: interrupt.reason,
        endedAt: new Date().toISOString(),
        transcript: [
          ...session.transcript,
          { speaker: 'user', text, at: new Date().toISOString() },
          {
            speaker: 'system',
            text: 'Safety escalation triggered before tool execution.',
            at: new Date().toISOString(),
          },
        ],
      })
      await finalizeVoiceSessionMemory(sessionId)
      return { escalated: true, reason: interrupt.reason }
    }

    if (speaker === 'user' && text.trim()) {
      return processVoiceTurn(sessionId, { text, speaker: 'user' })
    }

    return { escalated: false }
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Ultravox call disconnected'
    return handleUltravoxCallFailure(sessionId, reason)
  }
}

export async function handleUltravoxCallFailure(
  sessionId: string,
  reason: string
): Promise<{ sessionId: string; status: string; message: string; reason: string }> {
  const row = await repository.getVoiceSessionById(sessionId)
  if (!row) {
    return {
      sessionId,
      status: 'abandoned',
      message: 'Call disconnected. Please try again.',
      reason,
    }
  }

  const session = rowToSession(row as Record<string, unknown>)
  const metadata = {
    ...session.metadata,
    ultravoxError: reason,
    voiceProvider: session.metadata.voiceProvider ?? 'ultravox',
  }

  await repository.updateVoiceSession(sessionId, {
    status: 'abandoned',
    endedAt: new Date().toISOString(),
    metadata,
    escalationReason: `Ultravox call failure: ${reason}`,
  })

  logger.warn('Ultravox mid-call failure — session abandoned', { sessionId, reason })

  return {
    sessionId,
    status: 'abandoned',
    message: 'Call disconnected. Please try again.',
    reason,
  }
}

export async function completePatientIntake(sessionId: string, actorId = 'voice-intake') {
  const session = await getVoiceSession(sessionId)
  if (session.persona !== 'patient_intake') {
    throw new AppError(400, 'Not a patient intake session')
  }

  const { executeVoiceTool } = await import('../voice/toolHandlers')
  const ctx: SessionContext = {
    sessionId,
    patientId: session.patientId,
    organizationId: session.organizationId,
    actorId,
    language: 'en-IN',
    channel: session.channel,
  }

  if (!session.structuredIntake) {
    await executeVoiceTool(
      'patient_intake',
      'submitSymptomIntake',
      { symptoms: session.transcript.filter((t) => t.speaker === 'user').map((t) => t.text).join('; ') },
      ctx,
      session
    )
  }

  const { sessionPatch } = await executeVoiceTool(
    'patient_intake',
    'createDraftCase',
    {},
    ctx,
    session
  )

  if (sessionPatch) {
    await repository.updateVoiceSession(sessionId, {
      ...sessionPatch,
      status: 'completed',
      endedAt: new Date().toISOString(),
    })
  } else {
    await repository.updateVoiceSession(sessionId, {
      status: 'completed',
      endedAt: new Date().toISOString(),
    })
  }

  await finalizeVoiceSessionMemory(sessionId)

  return getVoiceSession(sessionId)
}
