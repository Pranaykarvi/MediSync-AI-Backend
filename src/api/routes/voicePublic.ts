import { Router } from 'express'
import { z } from 'zod'
import { asyncHandler } from '../../middleware/errorHandler'
import { validateBody } from '../../middleware/validate'
import { publicDemoLimiter } from '../../middleware/rateLimiter'
import { routeParam } from '../../lib/routeParams'
import * as voiceService from '../../services/voiceService'
import { env } from '../../config/env'
import { logger } from '../../lib/logger'

const router = Router()

const turnSchema = z.object({
  text: z.string().min(1).max(4000),
  language: z.string().optional(),
})

const INTAKE_LINK_EXPIRY_MS = 30 * 60 * 1000

function resolveJoinUrl(session: {
  persona: string
  status: string
  startedAt: string
  metadata: Record<string, unknown>
}): { joinUrl: string } | { error: string } {
  if (session.persona !== 'patient_intake') {
    return { error: 'This link is not a patient intake session.' }
  }
  if (session.status !== 'in_progress') {
    return { error: 'This intake session has already ended. Please ask the clinic for a new link.' }
  }
  if (Date.now() - new Date(session.startedAt).getTime() > INTAKE_LINK_EXPIRY_MS) {
    return { error: 'This intake link has expired. Please ask the clinic to send a new one.' }
  }
  const joinUrl = String(session.metadata.ultravoxJoinUrl ?? '')
  if (!joinUrl) {
    return { error: 'This intake session is not ready for a voice call. Please try again shortly.' }
  }
  return { joinUrl }
}

router.get(
  '/sessions/:token',
  publicDemoLimiter,
  asyncHandler(async (req, res) => {
    const session = await voiceService.getVoiceSessionByToken(routeParam(req.params.token))
    const join = resolveJoinUrl(session)
    res.json({
      id: session.id,
      persona: session.persona,
      status: session.status,
      language: session.metadata.language ?? 'en-IN',
      transcript: session.transcript,
      joinUrl: 'joinUrl' in join ? join.joinUrl : undefined,
    })
  })
)

// Token-based public join-url for the /voice/intake/[token] page. The access
// token (not the raw session id) is the capability — do not weaken this to
// id-based lookup. Validates persona, live status, and 30-minute expiry.
router.get(
  '/sessions/:token/join-url',
  publicDemoLimiter,
  asyncHandler(async (req, res) => {
    const session = await voiceService.getVoiceSessionByToken(routeParam(req.params.token))
    const join = resolveJoinUrl(session)
    if ('error' in join) {
      res.status(403).json({ error: 'INTAKE_LINK_INVALID', message: join.error })
      return
    }

    // First name only — this is an unauthenticated endpoint, so keep the
    // greeting friendly without exposing the full record.
    let patientName: string | undefined
    if (session.patientId && session.organizationId) {
      try {
        const { repository } = await import('../../db/repository')
        const patientRaw = await repository.getPatientById(session.patientId, session.organizationId)
        const fullName =
          patientRaw && typeof patientRaw === 'object'
            ? String((patientRaw as { name?: string }).name ?? '')
            : ''
        patientName = fullName.split(/\s+/)[0] || undefined
      } catch {
        patientName = undefined
      }
    }

    res.json({ joinUrl: join.joinUrl, sessionId: session.id, patientName })
  })
)

router.post(
  '/sessions/:token/turn',
  publicDemoLimiter,
  validateBody(turnSchema),
  asyncHandler(async (req, res) => {
    const session = await voiceService.getVoiceSessionByToken(routeParam(req.params.token))
    const result = await voiceService.processVoiceTurn(session.id, {
      text: req.body.text,
      speaker: 'user',
      language: req.body.language,
    })
    res.json(result)
  })
)

router.post(
  '/sessions/:token/complete',
  publicDemoLimiter,
  asyncHandler(async (req, res) => {
    const session = await voiceService.getVoiceSessionByToken(routeParam(req.params.token))
    const completed = await voiceService.completePatientIntake(session.id)
    res.json(completed)
  })
)

router.post(
  '/ultravox/transcript',
  asyncHandler(async (req, res) => {
    const sessionId = String(req.body.sessionId ?? req.body.metadata?.sessionId ?? '')
    const text = String(req.body.text ?? req.body.transcript ?? '')
    const speaker = req.body.speaker === 'assistant' ? 'assistant' : 'user'

    if (!sessionId || !text) {
      res.status(400).json({ error: 'sessionId and text are required' })
      return
    }

    const result = await voiceService.processUltravoxTranscript(sessionId, text, speaker)
    res.json(result)
  })
)

const ultravoxWebhookHandler = asyncHandler(async (req, res) => {
  const body = (Buffer.isBuffer(req.body) ? JSON.parse(req.body.toString()) : req.body) as {
    type?: string
    event?: string
    callId?: string
    reason?: string
    call?: { callId?: string; endReason?: string; metadata?: { sessionId?: string } }
  }

  const eventType = body.type ?? body.event ?? ''
  const callId = body.callId ?? body.call?.callId ?? ''
  const reason = body.reason ?? body.call?.endReason

  if (eventType === 'call.ended' || eventType === 'call.failed') {
    const result = await voiceService.handleUltravoxCallEvent(
      callId,
      eventType as 'call.ended' | 'call.failed',
      reason
    )
    logger.info('Ultravox webhook processed', { eventType, callId, result })
  }

  res.sendStatus(200)
})

// Ultravox call lifecycle webhook — configure this URL in the Ultravox console.
router.post('/webhook/ultravox', ultravoxWebhookHandler)
export { ultravoxWebhookHandler }

router.post(
  '/ultravox/error',
  asyncHandler(async (req, res) => {
    const sessionId = String(req.body.sessionId ?? req.body.metadata?.sessionId ?? '')
    const reason = String(req.body.error ?? req.body.reason ?? 'Ultravox call disconnected')

    if (!sessionId) {
      res.status(400).json({ error: 'sessionId is required' })
      return
    }

    const result = await voiceService.handleUltravoxCallFailure(sessionId, reason)
    res.json(result)
  })
)

/** Twilio Voice webhook — appointment taker persona entry point. */
router.post(
  '/twilio/voice',
  asyncHandler(async (req, res) => {
    const speech = String(req.body.SpeechResult ?? '')
    const callSid = String(req.body.CallSid ?? '')
    logger.info('Twilio voice webhook', { callSid, speechLength: speech.length })

    let sessionId = String(req.body.sessionId ?? '')
    if (!sessionId) {
      const created = await voiceService.createVoiceSession({
        persona: 'appointment_taker',
        channel: 'phone',
        organizationId: env.ORG_ID,
      })
      sessionId = created.id
    }

    const greeting =
      speech.length === 0
        ? 'Welcome to MediSync scheduling. How may I help you with your appointment today?'
        : (
            await voiceService.processVoiceTurn(sessionId, {
              text: speech,
              speaker: 'user',
            })
          ).turn.assistantText

    const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Aditi">${escapeXml(greeting)}</Say>
  <Gather input="speech" action="/api/v1/public/voice/twilio/voice?sessionId=${sessionId}" method="POST" speechTimeout="auto">
    <Say voice="Polly.Aditi">Please tell me your preferred date or say reschedule.</Say>
  </Gather>
</Response>`

    res.type('text/xml').send(twiml)
  })
)

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export default router
