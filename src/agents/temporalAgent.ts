import type { AgentContext, AgentResult } from './types'
import { callLLMJson, completeResult, errorResult } from './helpers'

export async function runTemporalAgent(context: AgentContext): Promise<AgentResult> {
  const started = Date.now()
  try {
    const history = context.patientHistory
    const llm = await callLLMJson(
      'Analyze longitudinal patient history. Output JSON with disease_trajectory, historical_context, consistency_score (0-100). If the timeline or current medications suggest the presentation could be a drug adverse effect or an alternative diagnosis not yet considered, also include suggested_adverse_effect (a short diagnosis name); otherwise omit it.',
      JSON.stringify({
        past_summaries: history.pastCaseSummaries,
        chronic_conditions: history.chronicConditions,
        current_complaint: context.chiefComplaint,
        medications: context.medications,
      })
    )

    const rawTrajectory = llm?.disease_trajectory
    const trajectory =
      typeof rawTrajectory === 'string'
        ? rawTrajectory
        : rawTrajectory && typeof rawTrajectory === 'object'
          ? String((rawTrajectory as { label?: string; type?: string }).label ??
              (rawTrajectory as { type?: string }).type ??
              'complex')
          : history.chronicConditions.length > 0
            ? 'progression'
            : 'new'
    const consistency =
      Number(llm?.consistency_score ?? (history.pastCaseSummaries.length > 0 ? 78 : 65))

    const rawContext = llm?.historical_context
    const historicalContext =
      typeof rawContext === 'string'
        ? rawContext
        : `Patient age ${history.age}, ${history.chronicConditions.length} chronic condition(s)`

    // Surface a possible medication adverse-effect / alternative explanation so
    // conflicts.ts (temporal_adverse_effect rule) can compare it against the
    // hypothesis list. The rule reads suggested_adverse_effect / adverse_effect_diagnosis.
    const suggestedAdverse =
      (typeof llm?.suggested_adverse_effect === 'string' && llm.suggested_adverse_effect) ||
      (typeof llm?.adverse_effect_diagnosis === 'string' && llm.adverse_effect_diagnosis) ||
      undefined

    return completeResult(
      'temporal',
      consistency,
      `Temporal analysis: ${trajectory} presentation with ${history.pastCaseSummaries.length} prior case(s) reviewed`,
      {
        disease_trajectory: trajectory,
        historical_context: historicalContext,
        consistency_score: consistency,
        past_cases_reviewed: history.pastCaseSummaries.length,
        ...(suggestedAdverse ? { suggested_adverse_effect: suggestedAdverse } : {}),
      },
      ['patient_history', 'prior_cases'],
      Date.now() - started
    )
  } catch (error) {
    return errorResult(
      'temporal',
      error instanceof Error ? error.message : 'Temporal agent failed',
      Date.now() - started
    )
  }
}
