import { fetchOutbreakData, REGIONAL_PREVALENCE } from '../lib/idsp'
import type { AgentContext, AgentResult } from './types'
import { completeResult, errorResult } from './helpers'

export async function runEpidemiologicalAgent(context: AgentContext): Promise<AgentResult> {
  const started = Date.now()
  try {
    const outbreaks = await fetchOutbreakData(context.state, context.district)
    const regional = REGIONAL_PREVALENCE[context.state] ?? []

    const priorAdjustments: Record<string, number> = {}
    for (const disease of regional) {
      priorAdjustments[disease] = 15
    }
    for (const outbreak of outbreaks) {
      if (
        outbreak.district.toLowerCase() === context.district.toLowerCase() ||
        outbreak.state === context.state
      ) {
        priorAdjustments[outbreak.disease] = (priorAdjustments[outbreak.disease] ?? 0) + 25
      }
    }

    const avgAdjustment =
      Object.values(priorAdjustments).length > 0
        ? Object.values(priorAdjustments).reduce((a, b) => a + b, 0) /
          Object.values(priorAdjustments).length
        : 50

    return completeResult(
      'epidemiological',
      Math.min(90, avgAdjustment + 35),
      outbreaks.length > 0
        ? `${outbreaks.length} active outbreak alert(s) in region; adjusted diagnostic priors`
        : `Applied regional prevalence priors for ${context.state}`,
      {
        prior_adjustments: priorAdjustments,
        regional_diseases: regional,
        active_outbreaks: outbreaks,
        prior_adjustment_score: avgAdjustment,
      },
      outbreaks.length > 0 ? ['idsp_api'] : ['regional_prevalence_table'],
      Date.now() - started
    )
  } catch (error) {
    return errorResult(
      'epidemiological',
      error instanceof Error ? error.message : 'Epidemiological agent failed',
      Date.now() - started
    )
  }
}
