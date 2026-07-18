import { env } from '../../config/env'
import { logger } from '../../lib/logger'
import { withResilienceOrThrow } from '../../lib/withResilience'
import { getPersonaVoiceConfig, type PersonaId } from '../../config/voicePersonas'
import type { VoiceCallProvider, VoiceCallSession } from './types'
import type { VoicePersonaConfig, SessionContext } from '../types'
import { toUltravoxToolSchemas } from './ultravoxTools'

export class UltravoxProvider implements VoiceCallProvider {
  async createCall(
    persona: VoicePersonaConfig,
    ctx: SessionContext
  ): Promise<VoiceCallSession> {
    if (!env.ULTRAVOX_API_KEY) {
      // Hard failure — a voice session must never silently degrade to
      // browser STT. Configure ULTRAVOX_API_KEY to enable voice sessions.
      throw new Error(
        'ULTRAVOX_NOT_CONFIGURED: ULTRAVOX_API_KEY is required to create voice sessions'
      )
    }

    // Voice IDs come from PERSONA_VOICE_CONFIG (UUIDs confirmed in the
    // Ultravox account) — the API takes the UUID, never the display name.
    const voiceConfig = getPersonaVoiceConfig(persona.id as PersonaId)
    const voiceId = voiceConfig.voiceId
    if (!voiceId || voiceId === 'default') {
      throw new Error(
        `ULTRAVOX_INVALID_VOICE: persona ${persona.id} has no real Ultravox voice ID configured`
      )
    }

    try {
      const response = await withResilienceOrThrow(
        async () => {
          const res = await fetch('https://api.ultravox.ai/api/calls', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-API-Key': env.ULTRAVOX_API_KEY!,
            },
            body: JSON.stringify({
              systemPrompt: persona.systemPrompt,
              voice: voiceId, // UUID string — not name
              languageHint: voiceConfig.languageHint,
              temperature: 0.3,
              maxDuration: '1800s',
              firstSpeaker: 'FIRST_SPEAKER_AGENT',
              joinTimeout: '30s',
              selectedTools: toUltravoxToolSchemas(persona.allowedTools),
              metadata: {
                sessionId: ctx.sessionId,
                persona: persona.id,
                patientId: ctx.patientId ?? '',
                organizationId: ctx.organizationId ?? '',
              },
            }),
          })
          if (!res.ok) {
            const body = await res.text()
            throw new Error(`Ultravox createCall HTTP ${res.status}: ${body.slice(0, 500)}`)
          }
          return (await res.json()) as { callId?: string; joinUrl?: string }
        },
        { timeoutMs: 15_000, retries: 1, circuitKey: 'ultravox' }
      )

      if (!response.joinUrl) {
        // Hard throw — never fall back silently
        throw new Error('ULTRAVOX_NO_JOIN_URL: Ultravox did not return a joinUrl')
      }

      logger.info('Ultravox session created', {
        persona: persona.id,
        voiceName: voiceConfig.voiceName,
        voiceId: voiceConfig.voiceId,
        callId: response.callId,
        voiceProvider: 'ultravox',
      })

      return {
        callId: String(response.callId ?? ctx.sessionId),
        joinUrl: response.joinUrl,
        provider: 'ultravox',
      }
    } catch (err) {
      // Log, then throw — NEVER return a browser fallback session
      logger.error('Ultravox call creation failed — NOT falling back to browser', {
        error: err instanceof Error ? err.message : String(err),
        persona: persona.id,
        voiceName: voiceConfig.voiceName,
        voiceId,
        sessionId: ctx.sessionId,
      })
      throw err
    }
  }
}

export const ultravoxProvider = new UltravoxProvider()
