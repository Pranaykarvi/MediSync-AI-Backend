import * as auditService from '../../services/auditService'
import { requireOrganizationId } from '../../lib/requireOrganizationId'
import type { SessionContext } from '../types'
import { listActiveAlertsForCase, requireAssignedCase, timeAgoText } from './shared'

export interface GetActiveAlertsInput {
  caseId: string
}

const TRIGGER_LABELS: Record<string, string> = {
  nlp: 'NLP Agent',
  hypothesis: 'Hypothesis Agent',
  lab: 'Lab Agent',
  drug: 'Drug Safety Agent',
  temporal: 'Temporal Agent',
  evidence: 'Evidence Agent',
  imaging: 'Imaging Agent',
  epidemiological: 'Epidemiological Agent',
  system: 'system monitor',
  voice: 'voice safety monitor',
  ml_model: 'risk model',
  rule_engine: 'clinical rules',
}

/**
 * Doctor Line: active alerts for a case, critical first, as a verbal summary
 * with a human-readable time since each was triggered.
 */
export async function getActiveAlertsHandler(
  input: GetActiveAlertsInput,
  ctx: SessionContext
): Promise<string> {
  const gate = await requireAssignedCase(input.caseId, ctx, 'unauthorized_alert_access_attempt')
  if (!gate.ok) return gate.denial

  const orgId = requireOrganizationId(ctx.organizationId)
  const sorted = await listActiveAlertsForCase(input.caseId, orgId)

  if (sorted.length === 0) {
    return 'There are no active alerts for this case. All alerts have been reviewed or dismissed.'
  }

  const criticalCount = sorted.filter((a) => a.severity === 'critical').length
  const warningCount = sorted.filter((a) => a.severity === 'warning').length

  const lines: string[] = []
  if (criticalCount > 0) {
    lines.push(
      `Warning: ${criticalCount} critical alert${criticalCount > 1 ? 's' : ''} require your attention.`
    )
  }
  lines.push(`${sorted.length} active alert${sorted.length > 1 ? 's' : ''} for this case:`)

  for (const alert of sorted) {
    const triggeredBy = TRIGGER_LABELS[alert.triggeredBy] ?? alert.triggeredBy
    lines.push(
      `${alert.severity.toUpperCase()}: ${alert.message} — triggered by ${triggeredBy} ${timeAgoText(alert.triggeredAt)}.`
    )
    if (alert.detail) {
      lines.push(`Detail: ${alert.detail}`)
    }
  }

  lines.push('You can review and dismiss alerts from the case workspace.')

  await auditService.log({
    actorId: ctx.actorId ?? 'unknown',
    actionType: 'alerts_accessed_via_voice',
    entityType: 'case',
    entityId: input.caseId,
    description: `Doctor accessed active alerts via Doctor Line. Count: ${sorted.length}`,
    organizationId: orgId,
    metadata: { alertCount: sorted.length, criticalCount, warningCount },
  })

  return lines.join(' ')
}
