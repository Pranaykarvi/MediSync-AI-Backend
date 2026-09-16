import type { AgentContext, AgentResult, NormalizedLab } from './types'
import { callLLMJson, completeResult } from './helpers'

const THRESHOLDS = [
  { flag: 'Critical hypoxia — ICU escalation risk' },
  { flag: 'Severe thrombocytopenia — dengue/ITP concern' },
  { flag: 'Marked inflammation — bacterial sepsis concern' },
  { flag: 'AKI — adjust drug dosing' },
]

// No lab data → skip rather than fabricate a confidence. status 'error' keeps the
// agent out of consensus (only 'complete' agents participate) without inventing a
// score. This is a deliberate skip, not a failure, so the message says so.
function skippedResult(durationMs: number): AgentResult {
  return {
    agentId: 'lab',
    status: 'error',
    confidence: 0,
    summary: 'Lab correlation skipped — no lab data',
    rawOutput: { skipped: true, reason: 'no_lab_data', flags: [], compatibility_scores: {} },
    sourcesUsed: [],
    errorMessage: 'skipped — no lab data',
    durationMs,
  }
}

export async function runLabAgent(
  context: AgentContext,
  _hypothesisResult?: AgentResult | null
): Promise<AgentResult> {
  const started = Date.now()

  // Labs are already normalised in buildContext (see lib/labs.ts). Guard anyway so a
  // malformed context degrades to a skip instead of throwing out of the pipeline.
  const labs: NormalizedLab[] = Array.isArray(context.labResults) ? context.labResults : []

  if (labs.length === 0) {
    return skippedResult(Date.now() - started)
  }

  const compatibilityScores: Record<string, number> = {}
  const flags: string[] = []

  if (context.vitals?.spo2 !== null && (context.vitals?.spo2 ?? 100) < 90) {
    flags.push('SpO2 < 90: critical hypoxia')
  }

  for (const lab of labs) {
    const name = lab.name.toLowerCase() // name is a guaranteed non-empty string post-normalisation
    if (name.includes('platelet') && lab.value < 50000) {
      flags.push('Platelet < 50,000/µL')
      compatibilityScores.dengue = (compatibilityScores.dengue ?? 70) + 15
      compatibilityScores.malaria = (compatibilityScores.malaria ?? 70) + 10
    }
    if (name.includes('crp') && lab.value > 100) {
      flags.push('CRP > 100 mg/L')
      compatibilityScores.sepsis = (compatibilityScores.sepsis ?? 65) + 15
    }
    // Surface any out-of-range result so abnormal labs actually reach the differential
    // (e.g. lipid panel: TC/LDL/TG above their reference max → flagged 'high').
    if (lab.flag === 'critical' || lab.flag === 'high' || lab.flag === 'low') {
      flags.push(`${lab.name} ${lab.flag}${lab.unit ? ` (${lab.value} ${lab.unit})` : ` (${lab.value})`}`)
    }
  }

  const llm = await callLLMJson(
    'You correlate lab values with diagnoses. Output JSON with compatibility_scores object.',
    JSON.stringify({ lab_results: labs, vitals: context.vitals, flags })
  )

  const scores =
    (llm?.compatibility_scores as Record<string, number> | undefined) ?? compatibilityScores
  const avgScore =
    Object.values(scores).length > 0
      ? Object.values(scores).reduce((a, b) => a + b, 0) / Object.values(scores).length
      : 75

  return completeResult(
    'lab',
    Math.min(95, avgScore),
    flags.length > 0
      ? `Lab correlation complete with ${flags.length} flags`
      : `Correlated ${labs.length} lab results with clinical context`,
    { compatibility_scores: scores, flags, thresholds: THRESHOLDS.map((t) => t.flag) },
    ['lab_results', 'vitals', 'clinical_thresholds'],
    Date.now() - started
  )
}
