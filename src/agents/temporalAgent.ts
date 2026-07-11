import type { AgentContext, AgentResult } from './types'
import { callLLMJson, completeResult, errorResult } from './helpers'

export async function runTemporalAgent(context: AgentContext): Promise<AgentResult> {
  const started = Date.now()
  try {
    const history = context.patientHistory
    const llm = await callLLMJson(
      'Analyze longitudinal patient history. Output JSON with disease_trajectory, historical_context, consistency_score (0-100).',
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

    return completeResult(
      'temporal',
      consistency,
      `Temporal analysis: ${trajectory} presentation with ${history.pastCaseSummaries.length} prior case(s) reviewed`,
      {
        disease_trajectory: trajectory,
        historical_context: historicalContext,
        consistency_score: consistency,
        past_cases_reviewed: history.pastCaseSummaries.length,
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
