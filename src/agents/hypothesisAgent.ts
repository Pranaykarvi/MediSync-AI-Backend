import { REGIONAL_PREVALENCE } from '../lib/idsp'
import type { AgentContext, AgentResult } from './types'
import { callLLMJson, completeResult, complaintToDiagnoses, errorResult, extractSymptoms } from './helpers'

const SYSTEM_PROMPT =
  'You are a clinical diagnostician AI. Generate differential diagnoses based on the clinical presentation. Always use ICD-11 codes. Output ONLY valid JSON.'

export async function runHypothesisAgent(
  context: AgentContext,
  nlpResult?: AgentResult
): Promise<AgentResult> {
  const started = Date.now()
  try {
    const symptoms = nlpResult?.rawOutput?.symptoms ?? extractSymptoms(context.clinicalNotes)
    const llm = await callLLMJson(
      SYSTEM_PROMPT,
      JSON.stringify({
        symptoms,
        demographics: context.patientHistory,
        district: context.district,
        state: context.state,
        chronic_conditions: context.patientHistory.chronicConditions,
        complaint: context.chiefComplaint,
      })
    )

    let hypotheses = complaintToDiagnoses(context.chiefComplaint, context.state)
    if (llm?.hypotheses && Array.isArray(llm.hypotheses)) {
      hypotheses = (llm.hypotheses as Array<Record<string, unknown>>).map((h, i) => ({
        rank: Number(h.rank ?? i + 1),
        diagnosisName: String(h.diagnosis_name ?? h.diagnosisName ?? 'Unknown'),
        icdCode: String(h.icd_code ?? h.icdCode ?? 'MG26'),
        confidence: Number(h.initial_confidence ?? h.confidence ?? 50),
      }))
    }

    const regional = REGIONAL_PREVALENCE[context.state] ?? []
    hypotheses = hypotheses.map((h) => {
      const match = regional.some((d) =>
        h.diagnosisName.toLowerCase().includes(d.toLowerCase().split(' ')[0] ?? '')
      )
      return match ? { ...h, confidence: Math.min(95, h.confidence + 15) } : h
    })

    const topConfidence = hypotheses[0]?.confidence ?? 50
    return completeResult(
      'hypothesis',
      topConfidence,
      `Generated ${hypotheses.length} differential diagnoses; top: ${hypotheses[0]?.diagnosisName ?? 'unknown'}`,
      { hypotheses },
      ['nlp_output', 'patient_demographics', 'regional_prevalence'],
      Date.now() - started
    )
  } catch (error) {
    return errorResult(
      'hypothesis',
      error instanceof Error ? error.message : 'Hypothesis agent failed',
      Date.now() - started
    )
  }
}
