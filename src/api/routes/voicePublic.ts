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

router.get(
  '/sessions/:token',
  publicDemoLimiter,
  asyncHandler(async (req, res) => {
    const session = await voiceService.getVoiceSessionByToken(routeParam(req.params.token))
    res.json({
      id: session.id,
      persona: session.persona,
      status: session.status,
      language: session.metadata.language ?? 'en-IN',
      transcript: session.transcript,
    })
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
