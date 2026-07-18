import { AAROGYA_SYSTEM_PROMPT } from './aarogya'
import { SCRIBE_SYSTEM_PROMPT } from './scribe'
import { SETU_SYSTEM_PROMPT } from './setu'
import { DOCTOR_LINE_SYSTEM_PROMPT } from './doctorLine'
import type { PersonaId } from '../../config/voicePersonas'

export { AAROGYA_SYSTEM_PROMPT, SCRIBE_SYSTEM_PROMPT, SETU_SYSTEM_PROMPT, DOCTOR_LINE_SYSTEM_PROMPT }

export function getSystemPrompt(personaId: PersonaId): string {
  switch (personaId) {
    case 'patient_intake':
      return AAROGYA_SYSTEM_PROMPT
    case 'doctor_dictation':
      return SCRIBE_SYSTEM_PROMPT
    case 'appointment_taker':
      return SETU_SYSTEM_PROMPT
    case 'doctor_line':
      return DOCTOR_LINE_SYSTEM_PROMPT
    default:
      throw new Error(`NO_SYSTEM_PROMPT: unknown personaId "${personaId as string}"`)
  }
}
