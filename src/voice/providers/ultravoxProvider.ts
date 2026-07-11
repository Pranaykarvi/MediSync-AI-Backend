import { env } from '../../config/env'
import { logger } from '../../lib/logger'
import type { VoiceCallProvider, VoiceCallSession } from './types'
import type { VoicePersonaConfig, SessionContext } from '../types'
import { toUltravoxToolSchemas } from './ultravoxTools'

export class UltravoxProvider implements VoiceCallProvider {
  async createCall(
    persona: VoicePersonaConfig,
    ctx: SessionContext
  ): Promise<VoiceCallSession> {
    if (!env.ULTRAVOX_API_KEY) {
      logger.warn('Ultravox not configured — returning browser fallback session')
      return {
        callId: `browser-${ctx.sessionId}`,
        provider: 'browser',
      }
    }

    const response = await fetch('https://api.ultravox.ai/api/calls', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': env.ULTRAVOX_API_KEY,
      },
      body: JSON.stringify({
        systemPrompt: persona.systemPrompt,
        model: 'fixie-ai/ultravox',
        voice: persona.voice?.ttsVoiceId ?? 'default',
        selectedTools: toUltravoxToolSchemas(persona.allowedTools),
        metadata: {
          sessionId: ctx.sessionId,
          persona: persona.id,
          patientId: ctx.patientId,
          organizationId: ctx.organizationId,
        },
      }),
    })

    if (!response.ok) {
      const body = await response.text()
      logger.error('Ultravox createCall failed — falling back to browser STT', {
        status: response.status,
        body,
        sessionId: ctx.sessionId,
      })
      return {
        callId: `browser-${ctx.sessionId}`,
        provider: 'browser',
      }
    }

    const data = (await response.json()) as { callId?: string; joinUrl?: string }
    return {
      callId: String(data.callId ?? ctx.sessionId),
      joinUrl: data.joinUrl,
      provider: 'ultravox',
    }
  }
}

export const ultravoxProvider = new UltravoxProvider()
