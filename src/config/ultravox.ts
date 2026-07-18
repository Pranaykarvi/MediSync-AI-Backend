import axios from 'axios'
import { env } from './env'
import { logger } from '../lib/logger'
import { PERSONA_VOICE_CONFIG, getPersonaVoiceConfig, type PersonaId } from './voicePersonas'

export interface UltravoxVoice {
  voiceId: string
  name: string
  primaryLanguage?: string
  provider?: string
  description?: string
}

let cachedVoices: UltravoxVoice[] = []

/**
 * Startup verification. Fetches the account's voice list and confirms each
 * persona's configured voiceId exists. The list is for verification logging
 * only — runtime calls always use PERSONA_VOICE_CONFIG (plus env overrides),
 * never a lookup against this cache. Logs loudly on a missing voice but
 * never throws at startup; the hard failure happens when the voice is used
 * in a call.
 */
export async function initUltravoxVoices(): Promise<void> {
  if (!env.ULTRAVOX_API_KEY) {
    logger.warn('ULTRAVOX_API_KEY not set — voice sessions will fail')
    return
  }

  try {
    const response = await axios.get<{ results?: UltravoxVoice[] } | UltravoxVoice[]>(
      'https://api.ultravox.ai/api/voices',
      {
        headers: { 'X-API-Key': env.ULTRAVOX_API_KEY },
        timeout: 10_000,
      }
    )

    const data = response.data
    cachedVoices = Array.isArray(data) ? data : (data.results ?? [])

    logger.info('Ultravox voices loaded', {
      total: cachedVoices.length,
    })

    // Verify each persona's configured voiceId exists in the account
    const voiceIdSet = new Set(cachedVoices.map((v) => v.voiceId))

    for (const personaId of Object.keys(PERSONA_VOICE_CONFIG) as PersonaId[]) {
      const config = getPersonaVoiceConfig(personaId) // env overrides included
      if (voiceIdSet.has(config.voiceId)) {
        logger.info(`Voice verified for persona ${personaId}`, {
          voiceName: config.voiceName,
          voiceId: config.voiceId,
          provider: config.provider,
        })
      } else {
        // Critical config error — log loudly but don't crash startup
        logger.error(`VOICE_NOT_FOUND: persona ${personaId} voice missing from account`, {
          voiceName: config.voiceName,
          voiceId: config.voiceId,
        })
      }
    }
  } catch (err) {
    logger.error('Failed to load Ultravox voice list', {
      error: err instanceof Error ? err.message : String(err),
    })
    // Do not throw — server still starts, calls will fail at runtime if key is wrong
  }
}

export function getCachedVoices(): UltravoxVoice[] {
  return cachedVoices
}
