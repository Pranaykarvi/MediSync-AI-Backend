import { checkInteractions } from '../lib/drugDatabase'
import type { AgentContext, AgentResult } from './types'
import { completeResult, errorResult } from './helpers'

export async function runDrugAgent(
  context: AgentContext,
  hypothesisResult?: AgentResult | null
): Promise<AgentResult> {
  const started = Date.now()
  try {
    const check = checkInteractions(context.medications, context.patientHistory.allergies)
    const hypotheses =
      (hypothesisResult?.rawOutput?.hypotheses as Array<{ diagnosisName: string }> | undefined) ??
      []

    const warnings = check.interactions.map((i) => ({
      severity: i.severity,
      drug1: i.drug1,
      drug2: i.drug2,
      description: i.description,
      recommendation: i.recommendation,
    }))

    const nlemFlags = hypotheses.filter((h) => /biologic|monoclonal/i.test(h.diagnosisName)).length

    let safetyScore = 90
    if (check.hasCritical) safetyScore -= 25
    if (check.allergyAlerts.length > 0) safetyScore -= 30
    if (nlemFlags > 0) safetyScore -= 10
    safetyScore = Math.max(20, safetyScore)

    return completeResult(
      'drug',
      safetyScore,
      check.hasCritical
        ? `Found ${warnings.length} drug interaction(s) including critical alerts`
        : `No critical drug interactions among ${context.medications.length} medications`,
      {
        warnings,
        allergy_alerts: check.allergyAlerts,
        safety_score: safetyScore,
        nlem_concerns: nlemFlags,
      },
      ['drug_database', 'patient_allergies', 'medication_list'],
      Date.now() - started
    )
  } catch (error) {
    return errorResult(
      'drug',
      error instanceof Error ? error.message : 'Drug agent failed',
      Date.now() - started
    )
  }
}
