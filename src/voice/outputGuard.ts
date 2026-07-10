import type { VoicePersonaId } from './types'

/** Phrases the patient intake bot must never speak aloud. */
export const BANNED_DIAGNOSTIC_PHRASES = [
  /\byou\s+have\b/i,
  /\blikely\s+(have|diagnosis|diagnosed)\b/i,
  /\bdiagnos(is|ed|ing)\b/i,
  /\btriage\s+(level|severity)\b/i,
  /\b(critical|emergency)\s+(case|condition|diagnosis)\b/i,
  /\b(red|orange|yellow|green)\s+triage\b/i,
  /\bprobability\s+of\b/i,
  /\bdifferential\s+diagnosis\b/i,
  /\bmost\s+likely\s+cause\b/i,
  /\bICD[\s-]?\d/i,
]

export function containsBannedDiagnosticPhrase(text: string): string | null {
  for (const pattern of BANNED_DIAGNOSTIC_PHRASES) {
    if (pattern.test(text)) {
      return pattern.source
    }
  }
  return null
}

export function sanitizeAssistantOutput(text: string, persona: VoicePersonaId): string {
  if (persona !== 'patient_intake') return text

  const banned = containsBannedDiagnosticPhrase(text)
  if (!banned) return text

  return (
    'Thank you for sharing that. I have recorded your symptoms for the clinical team. ' +
    'A doctor will review your information — I cannot provide a diagnosis over voice intake.'
  )
}

export function sessionTranscriptPassesBannedCheck(
  transcript: Array<{ speaker: string; text: string }>
): boolean {
  return transcript
    .filter((e) => e.speaker === 'assistant')
    .every((e) => !containsBannedDiagnosticPhrase(e.text))
}
