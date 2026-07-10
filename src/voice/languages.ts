/** Twelve Indian languages supported across voice personas (BCP-47 codes). */
export const VOICE_LANGUAGES = [
  'en-IN',
  'hi-IN',
  'ta-IN',
  'te-IN',
  'kn-IN',
  'ml-IN',
  'bn-IN',
  'mr-IN',
  'gu-IN',
  'pa-IN',
  'or-IN',
  'as-IN',
] as const

export type VoiceLanguageCode = (typeof VOICE_LANGUAGES)[number]

export function normalizeVoiceLanguage(code?: string): VoiceLanguageCode {
  if (!code) return 'en-IN'
  const short = code.split('-')[0]?.toLowerCase()
  const match = VOICE_LANGUAGES.find((l) => l.startsWith(`${short}-`))
  return match ?? 'en-IN'
}
