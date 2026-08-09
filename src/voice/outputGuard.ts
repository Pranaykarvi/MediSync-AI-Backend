import type { VoicePersonaId } from './types'

/** Personas that speak directly to patients and must never diagnose. */
export const PATIENT_FACING_PERSONAS: VoicePersonaId[] = ['patient_intake', 'appointment_taker']

/** Verbatim advisory closer Doctor Line must append to clinical recommendations. */
export const DOCTOR_LINE_ADVISORY =
  'This is advisory information to support your clinical judgment. ' +
  'The treatment decision rests entirely with you.'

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
  // Task B.3 — cover ALL patient-facing personas, not just patient_intake.
  if (!PATIENT_FACING_PERSONAS.includes(persona)) return text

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

/**
 * Task B.1 — ensure Doctor Line clinical responses always carry the advisory
 * closer. Non-destructive: appends the statement only when a clinical response
 * is missing it. No-op for other personas.
 */
export function validateAdvisoryCloser(text: string, persona: string): string {
  if (persona !== 'doctor_line') return text

  const CLINICAL_KEYWORDS = [
    'diagnosis',
    'differential',
    'recommend',
    'suggest',
    'consider',
    'treatment',
    'medication',
    'prescribe',
    'drug',
    'dose',
    'therapy',
    'management',
    'administer',
  ]

  const hasClinicalContent = CLINICAL_KEYWORDS.some((kw) => text.toLowerCase().includes(kw))

  if (hasClinicalContent && !text.includes(DOCTOR_LINE_ADVISORY)) {
    return text.trimEnd() + '\n\n' + DOCTOR_LINE_ADVISORY
  }

  return text
}

/**
 * Task B.2 — catch a patient-facing persona accidentally emitting diagnostic
 * language and replace it with a safe canned response.
 *
 * NOTE: the two broad patterns from the original spec — /this is [a-zA-Z]/ and
 * /sounds like [a-zA-Z]/ — are intentionally omitted. They match ordinary,
 * non-diagnostic speech ("This is Setu, how can I help?", "That sounds like
 * Tuesday works") and would corrupt normal conversation. The remaining
 * patterns are unambiguously diagnostic. Regexes deliberately do NOT use the
 * global flag to avoid lastIndex state leaking across calls.
 */
const EMERGENCY_DIAGNOSTIC_PATTERNS: RegExp[] = [
  /\byou\s+have\s+[a-z]/i,
  /\byou\s+are\s+suffering\s+from\b/i,
  /\byou'?ve\s+got\s+[a-z]/i,
  /\bdiagnosis\s+is\b/i,
  /\bit'?s\s+probably\s+[a-z]/i,
  /\bit\s+is\s+probably\s+[a-z]/i,
  /\bthis\s+could\s+be\s+(a\s+|an\s+)?[a-z]/i,
  /\bthis\s+might\s+be\s+(a\s+|an\s+)?[a-z]/i,
]

export function validateEmergencyDiagnosticLanguage(text: string, persona: string): string {
  if (!PATIENT_FACING_PERSONAS.includes(persona as VoicePersonaId)) return text

  const hasDiagnosticLanguage = EMERGENCY_DIAGNOSTIC_PATTERNS.some((p) => p.test(text))

  if (hasDiagnosticLanguage) {
    return (
      "I'm here to help collect your information for the doctor. " +
      'Only a doctor can tell you what you have. Let me continue gathering your details.'
    )
  }

  return text
}
