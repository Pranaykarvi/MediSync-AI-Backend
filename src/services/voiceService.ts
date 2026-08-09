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
import * as voiceOps from './voiceOpsService'
import { finalizeVoiceSessionMemory, loadMemoryContextForSession } from './memoryService'
import { buildClinicalContext } from '../voice/contextBuilder'
import type { Alert } from '../types/alert'
import type {
  SessionContext,
  TranscriptChunk,
  VoicePersonaConfig,
  VoicePersonaId,
  VoiceSessionRecord,
} from '../voice/types'

/**
 * Personas that brief a clinician about a specific case. For these, when a
 * caseId is supplied we prefetch the clinical picture and inject it into the
 * Ultravox system prompt (see buildCaseContextBlock).
 */
const CASE_CONTEXT_PERSONAS: ReadonlySet<VoicePersonaId> = new Set([
  'doctor_line',
  'doctor_dictation',
])

/**
 * Prefetch the full clinical picture for a case and render it as a system-prompt
 * context block. Best-effort: never throws — if any fetch fails the call still
 * proceeds with the base prompt (the agent can fall back to its tools).
 */
async function buildCaseContextBlock(
  caseId: string,
  organizationId?: string
): Promise<string | null> {
  try {
    // The case load must come first — alerts/events/prescriptions all key off
    // the caseId and patientId it returns.
    const caseData = await caseService.getCase(caseId, organizationId)
    if (!caseData) return null

    const { getPatientTimeline } = await import('./healthRecordService')
    const { listPrescriptions } = await import('./prescriptionService')

    const [alertsRaw, recentEvents, prescriptions] = await Promise.all([
      caseService.getCaseAlerts(caseId, organizationId).catch(() => [] as unknown[]),
      caseData.patientId && organizationId
        ? getPatientTimeline(caseData.patientId, organizationId, { limit: 10 }).catch(() => [])
        : Promise.resolve([]),
      listPrescriptions({ status: 'active' }, organizationId).catch(() => []),
    ])

    const alerts = alertsRaw as Alert[]
    const casePrescriptions = prescriptions.filter((rx) => rx.caseId === caseId)

    const block = buildClinicalContext({
      patient: {
        name: caseData.patientName,
        language: caseData.language,
      },
      case: {
        id: caseData.id,
        chiefComplaint: caseData.chiefComplaint,
        triageLevel: caseData.triageLevel,
        status: caseData.status,
        department: caseData.department,
      },
      differential: caseData.differential ?? [],
      recentEvents,
      documents: (caseData.uploadedDocuments ?? []).map((d) => ({
        name: d.fileName,
        type: d.fileType,
        ocrText: d.ocrText?.slice(0, 500),
        uploadedAt: d.uploadedAt,
      })),
      activeAlerts: alerts.map((a) => ({
        type: a.type,
        message: a.message,
        severity: a.severity,
      })),
      medications: casePrescriptions.flatMap((rx) =>
        (rx.drugs ?? []).map((drug) => ({
          name: drug.brandName || drug.genericName,
          dosage: drug.dosage,
          frequency: drug.frequency,
        }))
      ),
      labResults: (caseData.labResults ?? []).map((l) => ({
        name: l.name,
        value: l.value,
        unit: l.unit,
        status: l.status,
      })),
    })

    return block
  } catch (err) {
    logger.warn('Failed to build clinical context block for voice session', {
      caseId,
      err: err instanceof Error ? err.message : String(err),
    })
    return null
  }
}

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

  // For case-briefing personas, prefetch the clinical picture and inject it into
  // the system prompt so the agent opens the call already knowing the case.
  let personaForCall: VoicePersonaConfig = persona
  if (params.caseId && CASE_CONTEXT_PERSONAS.has(params.persona)) {
    const contextBlock = await buildCaseContextBlock(params.caseId, ctx.organizationId)
    const sections = [persona.systemPrompt]
    if (contextBlock) {
      sections.push('=== CURRENT PATIENT CONTEXT ===', contextBlock)
    }
    if (memoryContext) {
      sections.push('=== PATIENT MEMORY (past sessions) ===', memoryContext)
    }
    if (sections.length > 1) {
      // Clone — never mutate the shared VOICE_PERSONAS singleton.
      personaForCall = { ...persona, systemPrompt: sections.join('\n\n') }
    }
  }

  const callSession = await ultravoxProvider.createCall(personaForCall, ctx)

  logger.info('Voice session created', {
    persona: params.persona,
    voiceProvider: callSession.provider, // must be 'ultravox', never 'browser'
    callId: callSession.callId,
  })

  if (env.NODE_ENV === 'development' && callSession.provider !== 'ultravox') {
    throw new AppError(
      500,
      `VOICE_PROVIDER_MISMATCH: Expected ultravox, got ${callSession.provider}`
    )
  }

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
  const created = rowToSession(row as Record<string, unknown>)

  // Intake sessions surface on the reception dashboard from the moment they
  // are created — the queue row is enriched live by Aarogya's silent tool.
  if (params.persona === 'patient_intake' && created.organizationId) {
    repository
      .upsertReceptionQueueBySession({
        voiceSessionId: created.id,
        organizationId: created.organizationId,
        patientId: created.patientId,
        status: 'active',
      })
      .catch((err) =>
        logger.warn('Failed to create reception queue row', {
          sessionId: created.id,
          err: err instanceof Error ? err.message : String(err),
        })
      )
  }

  return created
}

export interface VoiceCasePreflight {
  patient: { name: string; age: number | null; sex: string | null; language: string | null }
  case: {
    id: string
    chiefComplaint: string
    triage: string
    status: string
    department: string
  }
  alerts: Array<{ type: string; message: string; severity: string }>
  differential: Array<{ name: string; confidence: number; icdCode: string }>
  recentEvents: Array<{ type: string; summary: string; date: string }>
  clinicalScores: Array<{ scoreType: string; scoreValue: number; interpretation: string }>
  labOrders: Array<{ tests: string[]; priority: string; status: string; orderedAt: string }>
}

/**
 * Read-only snapshot the frontend fetches BEFORE starting a voice call, so the
 * call panel can render the patient context alongside the live conversation.
 * Mirrors the data that buildCaseContextBlock injects into the agent's prompt.
 */
export async function getCasePreflight(
  caseId: string,
  organizationId?: string
): Promise<VoiceCasePreflight> {
  const caseData = await caseService.getCase(caseId, organizationId)
  if (!caseData) throw new AppError(404, 'Case not found')

  const { getPatientTimeline } = await import('./healthRecordService')
  const { getPatient } = await import('./patientService')

  const [alertsRaw, recentEvents, patient, scores, labOrders] = await Promise.all([
    caseService.getCaseAlerts(caseId, organizationId).catch(() => [] as unknown[]),
    caseData.patientId && organizationId
      ? getPatientTimeline(caseData.patientId, organizationId, { limit: 5 }).catch(() => [])
      : Promise.resolve([]),
    caseData.patientId
      ? getPatient(caseData.patientId, organizationId).catch(() => null)
      : Promise.resolve(null),
    voiceOps.listClinicalScores(caseId, organizationId).catch(() => []),
    voiceOps.listLabOrders(caseId, organizationId).catch(() => []),
  ])

  return {
    patient: {
      name: patient?.name ?? caseData.patientName ?? 'Unknown',
      age: patient?.age ?? null,
      sex: patient?.gender ?? null,
      language: patient?.language ?? caseData.language ?? null,
    },
    case: {
      id: caseData.id,
      chiefComplaint: caseData.chiefComplaint,
      triage: caseData.triageLevel,
      status: caseData.status,
      department: caseData.department,
    },
    alerts: (alertsRaw as Alert[]).map((a) => ({
      type: a.type,
      message: a.message,
      severity: a.severity,
    })),
    differential: (caseData.differential ?? []).slice(0, 3).map((d) => ({
      name: d.diagnosisName,
      confidence: d.confidence,
      icdCode: d.icdCode,
    })),
    recentEvents: recentEvents.slice(0, 5).map((e) => ({
      type: e.eventType,
      summary: e.summary ?? '',
      date: e.recordedAt,
    })),
    clinicalScores: scores.map((s) => ({
      scoreType: String(s.scoreType ?? ''),
      scoreValue: Number(s.scoreValue ?? 0),
      interpretation: String(s.interpretation ?? ''),
    })),
    labOrders: labOrders.map((o) => ({
      tests: Array.isArray(o.tests) ? (o.tests as unknown[]).map(String) : [],
      priority: String(o.priority ?? 'routine'),
      status: String(o.status ?? 'pending'),
      orderedAt: String(o.orderedAt ?? ''),
    })),
  }
}

export async function getVoiceSession(id: string, organizationId?: string): Promise<VoiceSessionRecord> {
  const row = await repository.getVoiceSessionById(id, organizationId)
  if (!row) throw new AppError(404, 'Voice session not found')
  return rowToSession(row as Record<string, unknown>)
}

/** System-scope loader for webhook / runtime flows keyed by session UUID. */
async function getVoiceSessionSystem(id: string): Promise<VoiceSessionRecord> {
  const row = await repository.getVoiceSessionByIdSystem(id)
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
  const session = await getVoiceSessionSystem(sessionId)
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

  if (session.organizationId && session.patientId) {
    const { createEvent } = await import('./healthRecordService')
    createEvent({
      patientId: session.patientId,
      organizationId: session.organizationId,
      eventType: 'alert_triggered',
      summary: `Clinical alert: Voice intake safety escalation (severity: critical, triggered by voice)`,
      clinicalData: {
        alertType: 'voice_escalation',
        severity: 'critical',
        message: 'Voice intake safety escalation',
        detail: reason,
        triggeredBy: 'voice',
      },
      caseId: session.caseId,
      voiceSessionId: session.id,
      recordedBy: 'system',
    }).catch((err) =>
      logger.warn('Health record event failed: alert_triggered', { err: String(err) })
    )
  }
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
    const session = await getVoiceSessionSystem(sessionId)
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
  const row = await repository.getVoiceSessionByIdSystem(sessionId)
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

/**
 * Ultravox webhook entry point for call lifecycle events. call.ended maps to
 * a completed session; call.failed (or any error event) maps to abandoned.
 * Both transitions are audit-logged so orphaned sessions are traceable.
 */
export async function handleUltravoxCallEvent(
  ultravoxCallId: string,
  eventType: 'call.ended' | 'call.failed',
  reason?: string
): Promise<{ sessionId?: string; status: string }> {
  const row = await repository.getVoiceSessionByUltravoxCallId(ultravoxCallId)
  if (!row) {
    logger.warn('Ultravox webhook for unknown call', { ultravoxCallId, eventType })
    return { status: 'unknown_call' }
  }

  const session = rowToSession(row as Record<string, unknown>)
  if (session.status !== 'in_progress') {
    return { sessionId: session.id, status: session.status }
  }

  const newStatus = eventType === 'call.ended' ? 'completed' : 'abandoned'

  await repository.updateVoiceSession(session.id, {
    status: newStatus,
    endedAt: new Date().toISOString(),
    escalationReason:
      eventType === 'call.failed' ? `Ultravox call failure: ${reason ?? 'unknown'}` : undefined,
    metadata: { ...session.metadata, ultravoxEndEvent: eventType, ultravoxEndReason: reason ?? null },
  })

  const auditService = await import('./auditService')
  await auditService.log({
    actorId: 'system',
    actionType: newStatus === 'abandoned' ? 'voice_session_abandoned' : 'voice_session_ended',
    entityType: 'voice_session',
    entityId: session.id,
    description: `Ultravox ${eventType}: ${reason ?? 'no reason given'}`,
    organizationId: session.organizationId,
  })

  if (newStatus === 'completed') {
    await finalizeVoiceSessionMemory(session.id)
  }

  if (newStatus === 'completed' && session.persona === 'patient_intake') {
    // Fire and forget — post-call summarization + health record + queue close
    void import('./intakeProcessingService')
      .then(({ processCompletedIntakeCall }) => processCompletedIntakeCall(session.id))
      .catch((err) =>
        logger.error('Intake post-processing failed', {
          sessionId: session.id,
          err: err instanceof Error ? err.message : String(err),
        })
      )
  }

  if (newStatus === 'abandoned' && session.persona === 'patient_intake') {
    repository
      .updateReceptionQueueBySession(session.id, {
        status: 'abandoned',
        callEndedAt: new Date().toISOString(),
      })
      .catch(() => undefined)
  }

  if (newStatus === 'completed' && session.persona === 'doctor_line') {
    if (session.patientId && session.organizationId) {
      const startedAtMs = new Date(session.startedAt).getTime()
      void import('./healthRecordService')
        .then(({ createEvent }) =>
          createEvent({
            patientId: session.patientId!,
            organizationId: session.organizationId!,
            eventType: 'doctor_call',
            summary: 'Doctor voice consultation via Doctor Line',
            clinicalData: {
              sessionId: session.id,
              durationMs: Number.isFinite(startedAtMs) ? Date.now() - startedAtMs : null,
            },
            voiceSessionId: session.id,
            caseId: session.caseId,
            recordedBy: String(session.metadata.actorId ?? 'doctor_line'),
          })
        )
        .catch((err) =>
          logger.warn('Health record event failed: doctor_call', {
            err: err instanceof Error ? err.message : String(err),
          })
        )
    }
  }

  return { sessionId: session.id, status: newStatus }
}

export async function completePatientIntake(sessionId: string, actorId = 'voice-intake') {
  const session = await getVoiceSessionSystem(sessionId)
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

  void import('./intakeProcessingService')
    .then(({ processCompletedIntakeCall }) => processCompletedIntakeCall(sessionId))
    .catch((err) =>
      logger.error('Intake post-processing failed', {
        sessionId,
        err: err instanceof Error ? err.message : String(err),
      })
    )

  return getVoiceSessionSystem(sessionId)
}
