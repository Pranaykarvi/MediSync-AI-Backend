import type { SafetyInterrupt, TranscriptChunk, VoiceChannel } from './types'

/** Critical patterns — local match only, no LLM dependency. */
export const CRITICAL_SAFETY_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bchest\s+pain\b/i, label: 'chest_pain' },
  { pattern: /\bcan(?:'|no)?t\s+breathe\b/i, label: 'cant_breathe' },
  { pattern: /\b(difficulty|trouble)\s+breathing\b/i, label: 'breathing_difficulty' },
  { pattern: /\bsevere\s+bleeding\b/i, label: 'severe_bleeding' },
  { pattern: /\b(unconscious|passed\s+out|loss\s+of\s+consciousness)\b/i, label: 'loss_of_consciousness' },
  { pattern: /\b(suicidal|kill\s+myself|end\s+my\s+life)\b/i, label: 'suicidal_ideation' },
  { pattern: /\b(severe\s+headache|vision\s+changes).*(pregnant|pregnancy)\b/i, label: 'obstetric_red_flag' },
  { pattern: /\b(pregnant|pregnancy).*(severe\s+headache|vision\s+changes)\b/i, label: 'obstetric_red_flag' },
  { pattern: /\b(preeclampsia|eclampsia|seizure).*(pregnant|pregnancy)\b/i, label: 'obstetric_red_flag' },
  { pattern: /\b(bleeding|contractions).*(pregnant|pregnancy|trimester)\b/i, label: 'obstetric_bleeding' },
  { pattern: /\bstroke\b/i, label: 'stroke_symptoms' },
  // Richer FAST stroke phrasing (Task 2.6).
  { pattern: /\bface\s+(is\s+)?drooping\b/i, label: 'stroke_symptoms' },
  { pattern: /\barm\s+(is\s+)?(weak|numb)\b/i, label: 'stroke_symptoms' },
  { pattern: /\b(can(?:'|no)?t\s+speak|slurred\s+speech)\b/i, label: 'stroke_symptoms' },
  { pattern: /\bworst\s+headache\s+(of\s+my\s+life|ever)\b/i, label: 'stroke_symptoms' },
  { pattern: /\bheart\s+attack\b/i, label: 'heart_attack' },
  // Pediatric emergencies (Task 2.6).
  { pattern: /\b(child|baby|infant)\s+(is\s+)?(not\s+breathing|unconscious|turning\s+blue)\b/i, label: 'pediatric_emergency' },
  { pattern: /\b(child|baby|infant).*(seizure|convulsion)\b/i, label: 'pediatric_emergency' },
  // Sepsis red-flag combination: high fever + confusion (Task 2.6).
  { pattern: /\bhigh\s+fever\b(?=.*\b(confus|disorient|not\s+urinat|can(?:'|no)?t\s+urinat)\w*)/i, label: 'sepsis' },
]

export function checkSafetyInterrupt(
  chunk: TranscriptChunk,
  channel: VoiceChannel
): SafetyInterrupt | null {
  const text = chunk.text.trim()
  if (!text) return null

  for (const { pattern, label } of CRITICAL_SAFETY_PATTERNS) {
    if (pattern.test(text)) {
      return {
        matchedPattern: label,
        reason: `Critical symptom detected: ${label.replace(/_/g, ' ')}`,
        action: channel === 'phone' ? 'escalate_phone' : 'escalate_web_alert',
      }
    }
  }

  return null
}
