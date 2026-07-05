import type { AgentContext, AgentResult } from './types'
import { callLLMJson, completeResult, errorResult, extractSymptoms } from './helpers'

const SYSTEM_PROMPT =
  'You are a clinical NLP specialist AI. Extract structured clinical information from doctor notes. Output ONLY valid JSON. Never add commentary.'

export async function runNlpAgent(context: AgentContext): Promise<AgentResult> {
  const started = Date.now()
  try {
    const notes = `${context.clinicalNotes}\n${context.chiefComplaint}`.trim()
    const llm = await callLLMJson(
      SYSTEM_PROMPT,
      JSON.stringify({
        notes,
        complaint: context.chiefComplaint,
        language: context.language,
      })
    )

    const symptoms = llm?.symptoms
      ? (llm.symptoms as unknown[])
      : extractSymptoms(notes).map((name) => ({ name, negated: false }))

    let confidence = 70
    if (notes.length < 50) confidence -= 10
    if (Array.isArray(symptoms) && symptoms.length > 0) {
      confidence += 5 * Math.min(symptoms.length, 4)
    }
    confidence = Math.min(95, Math.max(40, confidence))

    const rawOutput = llm ?? {
      symptoms,
      vitals_mentioned: context.vitals,
      family_history: [],
      social_history: { smoking: 'unknown', alcohol: 'unknown' },
      urgency_signals:
        context.vitals?.spo2 !== null && (context.vitals?.spo2 ?? 100) < 90 ? ['hypoxia'] : [],
      language_detected: context.language,
    }

    return completeResult(
      'nlp',
      confidence,
      `Extracted ${Array.isArray(symptoms) ? symptoms.length : 0} clinical entities from notes`,
      rawOutput as Record<string, unknown>,
      ['clinical_notes', 'chief_complaint'],
      Date.now() - started
    )
  } catch (error) {
    return errorResult(
      'nlp',
      error instanceof Error ? error.message : 'NLP agent failed',
      Date.now() - started
    )
  }
}
