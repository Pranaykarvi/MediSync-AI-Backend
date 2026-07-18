import { env } from './env'

export type PersonaId =
  | 'patient_intake'
  | 'doctor_dictation'
  | 'appointment_taker'
  | 'doctor_line'

export interface PersonaVoiceConfig {
  personaId: PersonaId
  personaName: string
  voiceId: string
  voiceName: string
  provider: string
  languageHint: string
}

/**
 * Confirmed voice IDs present in our Ultravox account. The voiceId UUID is
 * what goes in the Ultravox API call body — the name is for logging only.
 * Do not change these without checking the Ultravox account first
 * (initUltravoxVoices verifies each one at startup).
 */
export const PERSONA_VOICE_CONFIG: Record<PersonaId, PersonaVoiceConfig> = {
  patient_intake: {
    personaId: 'patient_intake',
    personaName: 'Aarogya',
    voiceId: '26b36187-9e6c-481c-90e3-a991baac0496',
    voiceName: 'Anika',
    provider: 'Cartesia',
    languageHint: 'en-IN',
  },
  doctor_dictation: {
    personaId: 'doctor_dictation',
    personaName: 'MediSync Scribe',
    voiceId: 'f90da51d-8133-4d19-aa0f-4ec99e14cb85',
    voiceName: 'Riya',
    provider: 'Inworld',
    languageHint: 'en-IN',
  },
  appointment_taker: {
    personaId: 'appointment_taker',
    personaName: 'Setu',
    voiceId: 'a5240e49-d754-45e1-b1f3-a5438713d109',
    voiceName: 'Sindhu',
    provider: 'Cartesia',
    languageHint: 'en-IN',
  },
  doctor_line: {
    personaId: 'doctor_line',
    personaName: 'Doctor Line',
    voiceId: 'e5b02347-6709-43a9-b523-12687cbd9bec',
    voiceName: 'Vikram',
    provider: 'Cartesia',
    languageHint: 'en-IN',
  },
}

/**
 * Resolve the voice config for a persona. Env vars are optional overrides —
 * if set, they take precedence over the hardcoded source of truth above.
 */
export function getPersonaVoiceConfig(personaId: PersonaId): PersonaVoiceConfig {
  const base = PERSONA_VOICE_CONFIG[personaId]
  if (!base) {
    throw new Error(`UNKNOWN_PERSONA: No voice config found for persona "${personaId}"`)
  }

  const envVarMap: Record<PersonaId, string> = {
    patient_intake: env.ULTRAVOX_VOICE_PATIENT_INTAKE ?? '',
    doctor_dictation: env.ULTRAVOX_VOICE_DOCTOR_DICTATION ?? '',
    appointment_taker: env.ULTRAVOX_VOICE_APPOINTMENT_TAKER ?? '',
    doctor_line: env.ULTRAVOX_VOICE_DOCTOR_LINE ?? '',
  }

  const envVoiceId = envVarMap[personaId]

  return {
    ...base,
    voiceId: envVoiceId || base.voiceId,
  }
}
