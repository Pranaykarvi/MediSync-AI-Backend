import { repository } from '../db/repository'
import { logger } from '../lib/logger'
import * as auditService from '../services/auditService'
import { notifyDoctorCriticalAlert } from '../services/notificationService'
import type { Alert } from '../types/alert'
import type { Case } from '../types/case'
import type { OrganizationMember } from '../types/org'

const ESCALATION_THRESHOLD_MS = 15 * 60 * 1000

function isAlert(value: unknown): value is Alert {
  return typeof value === 'object' && value !== null && 'severity' in value
}

function isCase(value: unknown): value is Case & { organizationId?: string } {
  return typeof value === 'object' && value !== null && 'id' in value
}

function isOrgMember(value: unknown): value is OrganizationMember {
  return typeof value === 'object' && value !== null && 'clerkUserId' in value
}

async function notifyAssignedDoctor(alert: Alert, organizationId: string): Promise<void> {
  if (!alert.caseId) return
  const caseRaw = await repository.getCaseById(alert.caseId, organizationId)
  if (!isCase(caseRaw)) return
  const doctorId = (caseRaw as { assignedDoctorId?: string }).assignedDoctorId
  if (!doctorId) return

  const memberRaw = await repository.getOrganizationMemberByClerkId(doctorId)
  const email = isOrgMember(memberRaw) ? memberRaw.email : ''
  const phone = isOrgMember(memberRaw)
    ? String((memberRaw as { phone?: string }).phone ?? '')
    : ''
  if (!email && !phone) return

  await notifyDoctorCriticalAlert(phone, email, {
    type: alert.type,
    patientName: alert.patientName ?? 'Patient',
    message: `${alert.message} — unreviewed for over 15 minutes, escalated automatically`,
    caseId: alert.caseId,
  })
}

async function escalateForOrganization(organizationId: string): Promise<number> {
  const activeAlerts = (
    await repository.listAlerts({ severity: 'critical', status: 'active', organizationId })
  ).filter(isAlert)
  if (activeAlerts.length === 0) return 0

  const now = Date.now()
  const stale = activeAlerts.filter((alert) => {
    const age = now - new Date(alert.triggeredAt).getTime()
    return age >= ESCALATION_THRESHOLD_MS
  })

  for (const alert of stale) {
    try {
      await repository.updateAlert(
        alert.id,
        {
          status: 'escalated',
          reviewedAt: new Date().toISOString(),
          reviewedBy: 'system',
        },
        organizationId
      )

      try {
        await notifyAssignedDoctor(alert, organizationId)
      } catch (notifyErr) {
        logger.warn('alertMonitor: doctor notification failed', {
          alertId: alert.id,
          error: notifyErr instanceof Error ? notifyErr.message : String(notifyErr),
        })
      }

      await auditService.log({
        actorId: 'system',
        actionType: 'alert_escalated',
        entityType: 'alert',
        entityId: alert.id,
        description: `Critical alert unreviewed for >15 minutes — auto-escalated (${alert.type})`,
        metadata: { caseId: alert.caseId, triggeredAt: alert.triggeredAt },
        organizationId,
      })
    } catch (err) {
      logger.error('alertMonitor: escalation failed for alert', {
        alertId: alert.id,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return stale.length
}

/**
 * Escalates critical alerts that have been active for more than 15 minutes
 * without review: status → 'escalated', assigned doctor notified, audit
 * logged. Runs every 5 minutes (see jobs/scheduler.ts), iterating each
 * organization so alert queries stay tenant-scoped.
 */
export async function runAlertMonitor(): Promise<void> {
  try {
    const organizations = await repository.listOrganizations()
    let escalated = 0

    for (const org of organizations) {
      const orgId =
        typeof org === 'object' && org !== null ? String((org as { id?: unknown }).id ?? '') : ''
      if (!orgId) continue
      try {
        escalated += await escalateForOrganization(orgId)
      } catch (err) {
        logger.error('alertMonitor: organization sweep failed', {
          organizationId: orgId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    if (escalated > 0) {
      logger.warn('alertMonitor: escalated stale critical alerts', { count: escalated })
    } else {
      logger.debug('alertMonitor: no stale critical alerts to escalate')
    }
  } catch (error) {
    logger.error('alertMonitor: failed', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
