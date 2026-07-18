import * as caseService from '../../services/caseService'
import * as auditService from '../../services/auditService'
import { requireOrganizationId } from '../../lib/requireOrganizationId'
import { logger } from '../../lib/logger'
import type { SessionContext } from '../types'
import { requireAssignedCase } from './shared'

export interface TriggerPipelineReanalysisInput {
  caseId: string
  reason?: string
}

const MIN_MINUTES_BETWEEN_RUNS = 2

/**
 * Doctor Line: re-run all 8 agents for the case. Fires the exact same
 * service path as POST /cases/:id/pipeline/trigger (caseService.triggerPipeline
 * → async runPipeline), guarded by the assignment check, an already-running
 * check, and a 2-minute rate limit.
 */
export async function triggerPipelineReanalysisHandler(
  input: TriggerPipelineReanalysisInput,
  ctx: SessionContext
): Promise<string> {
  const gate = await requireAssignedCase(
    input.caseId,
    ctx,
    'unauthorized_pipeline_trigger_attempt'
  )
  if (!gate.ok) return gate.denial
  const { caseData } = gate

  if (caseData.pipelineStatus === 'running') {
    return 'The AI pipeline is already running for this case. Please wait for it to complete before triggering a new analysis.'
  }

  // Rate limit: no more than one run per 2 minutes per case
  const pipelineStartedAt = (caseData as { pipelineStartedAt?: string }).pipelineStartedAt
  if (pipelineStartedAt) {
    const minutesSinceLastRun = (Date.now() - new Date(pipelineStartedAt).getTime()) / 60_000
    if (minutesSinceLastRun >= 0 && minutesSinceLastRun < MIN_MINUTES_BETWEEN_RUNS) {
      const secsRemaining = Math.ceil((MIN_MINUTES_BETWEEN_RUNS - minutesSinceLastRun) * 60)
      return `The pipeline was last run ${Math.floor(minutesSinceLastRun * 60)} seconds ago. Please wait ${secsRemaining} more seconds before triggering another analysis.`
    }
  }

  const orgId = requireOrganizationId(ctx.organizationId)

  try {
    await caseService.triggerPipeline(input.caseId, ctx.actorId ?? 'voice_doctor_line', orgId)
  } catch (err) {
    logger.error('Pipeline re-analysis trigger failed via voice', {
      caseId: input.caseId,
      actorId: ctx.actorId,
      error: err instanceof Error ? err.message : String(err),
    })
    return 'I was unable to start the re-analysis due to a technical issue. Please try again from the case workspace.'
  }

  await auditService.log({
    actorId: ctx.actorId ?? 'unknown',
    actionType: 'pipeline_reanalysis_triggered_via_voice',
    entityType: 'case',
    entityId: input.caseId,
    description: `Doctor triggered pipeline re-analysis via Doctor Line. Reason: ${input.reason ?? 'not specified'}`,
    organizationId: orgId,
    metadata: { reason: input.reason ?? 'not specified', source: 'voice_doctor_line' },
  })

  return 'Re-analysis started. All eight agents are now running with the latest case data. This typically takes 20 to 30 seconds. You can ask me for the differential or lab summary again once it completes, or check the case workspace for live progress.'
}
