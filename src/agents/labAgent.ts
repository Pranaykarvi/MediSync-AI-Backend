import type { AgentContext, AgentResult } from './types'
import { callLLMJson, completeResult, errorResult } from './helpers'

const THRESHOLDS = [
  { flag: 'Critical hypoxia — ICU escalation risk' },
  { flag: 'Severe thrombocytopenia — dengue/ITP concern' },
  { flag: 'Marked inflammation — bacterial sepsis concern' },
  { flag: 'AKI — adjust drug dosing' },
]

export async function runLabAgent(
  context: AgentContext,
  _hypothesisResult?: AgentResult | null
): Promise<AgentResult> {
  const started = Date.now()
  try {
    const compatibilityScores: Record<string, number> = {}
    const flags: string[] = []

    if (context.vitals?.spo2 !== null && (context.vitals?.spo2 ?? 100) < 90) {
      flags.push('SpO2 < 90: critical hypoxia')
    }

    for (const lab of context.labResults) {
      const name = lab.testName.toLowerCase()
      if (name.includes('platelet') && lab.value < 50000) {
        flags.push('Platelet < 50,000/µL')
        compatibilityScores.dengue = (compatibilityScores.dengue ?? 70) + 15
        compatibilityScores.malaria = (compatibilityScores.malaria ?? 70) + 10
      }
      if (name.includes('crp') && lab.value > 100) {
        flags.push('CRP > 100 mg/L')
        compatibilityScores.sepsis = (compatibilityScores.sepsis ?? 65) + 15
      }
    }

    const llm = await callLLMJson(
      'You correlate lab values with diagnoses. Output JSON with compatibility_scores object.',
      JSON.stringify({ lab_results: context.labResults, vitals: context.vitals, flags })
    )

    const scores =
      (llm?.compatibility_scores as Record<string, number> | undefined) ?? compatibilityScores
    const avgScore =
      Object.values(scores).length > 0
        ? Object.values(scores).reduce((a, b) => a + b, 0) / Object.values(scores).length
        : context.labResults.length > 0
          ? 75
          : 55

    return completeResult(
      'lab',
      Math.min(95, avgScore),
      flags.length > 0
        ? `Lab correlation complete with ${flags.length} critical flags`
        : `Correlated ${context.labResults.length} lab results with clinical context`,
      { compatibility_scores: scores, flags, thresholds: THRESHOLDS.map((t) => t.flag) },
      ['lab_results', 'vitals', 'clinical_thresholds'],
      Date.now() - started
    )
  } catch (error) {
    return errorResult('lab', error instanceof Error ? error.message : 'Lab agent failed', Date.now() - started)
  }
}
