import { repository } from '../../db/repository'
import * as auditService from '../../services/auditService'
import { requireOrganizationId } from '../../lib/requireOrganizationId'
import type { Case } from '../../types/case'
import type { Alert } from '../../types/alert'
import type { SessionContext } from '../types'

export const ADVISORY_STATEMENT =
  'This is advisory information to support your clinical judgment. The treatment decision rests entirely with you.'

function isCase(value: unknown): value is Case {
  return typeof value === 'object' && value !== null && 'id' in value
}

function isAlert(value: unknown): value is Alert {
  return typeof value === 'object' && value !== null && 'severity' in value
}

export type AssignedCaseResult =
  | { ok: true; caseData: Case & { assignedDoctorId?: string; organizationId?: string } }
  | { ok: false; denial: string }

/**
 * Doctor Line access gate: the case must exist in the caller's org AND be
 * assigned to the calling doctor. Denials are audit-logged with the given
 * actionType so unauthorized attempts are traceable.
 */
export async function requireAssignedCase(
  caseId: string,
  ctx: SessionContext,
  deniedActionType: string
): Promise<AssignedCaseResult> {
  const orgId = requireOrganizationId(ctx.organizationId)
  const doctorId = ctx.actorId
  if (!doctorId) {
    return { ok: false, denial: 'I could not verify your identity for this session.' }
  }

  const caseRaw = await repository.getCaseById(caseId, orgId)
  if (!isCase(caseRaw)) {
    return { ok: false, denial: 'I could not find that case. Please verify the case ID.' }
  }

  const caseData = caseRaw as Case & { assignedDoctorId?: string; organizationId?: string }
  if (String(caseData.assignedDoctorId ?? '') !== doctorId) {
    await auditService.log({
      actorId: doctorId,
      actionType: deniedActionType,
      entityType: 'case',
      entityId: caseId,
      description: 'Doctor Line access denied — case not assigned to this doctor',
      organizationId: orgId,
    })
    return {
      ok: false,
      denial:
        'I can only discuss cases assigned to you. This case is assigned to a different physician. If you need access, please speak with the hospital administrator.',
    }
  }

  return { ok: true, caseData }
}

const SEVERITY_ORDER: Record<string, number> = { critical: 0, warning: 1, info: 2 }

/**
 * Single source of truth for active-alert retrieval on a case — used by both
 * getActiveAlerts and getAssignedPatientSummary. Sorted critical first, then
 * most recent.
 */
export async function listActiveAlertsForCase(
  caseId: string,
  organizationId: string
): Promise<Alert[]> {
  const alerts = (
    await repository.listAlerts({ caseId, organizationId, status: 'active' })
  ).filter(isAlert)

  return [...alerts].sort((a, b) => {
    const bySeverity =
      (SEVERITY_ORDER[a.severity] ?? 2) - (SEVERITY_ORDER[b.severity] ?? 2)
    if (bySeverity !== 0) return bySeverity
    return new Date(b.triggeredAt).getTime() - new Date(a.triggeredAt).getTime()
  })
}

/** Human-readable elapsed time for voice ("5 minutes ago", "3 hours ago"). */
export function timeAgoText(iso: string): string {
  const minutesAgo = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  if (minutesAgo < 60) {
    return `${minutesAgo} minute${minutesAgo !== 1 ? 's' : ''} ago`
  }
  const hoursAgo = Math.round(minutesAgo / 60)
  return `${hoursAgo} hour${hoursAgo !== 1 ? 's' : ''} ago`
}
