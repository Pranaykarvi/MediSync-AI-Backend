import { repository, type AlertFilters } from '../db/repository'
import * as auditService from './auditService'
import { AppError } from '../middleware/errorHandler'
import { requireOrganizationId } from '../lib/tenantScope'
import type { Alert, AlertStatus } from '../types/alert'

function isAlert(value: unknown): value is Alert {
  return typeof value === 'object' && value !== null && 'severity' in value
}

export async function listAlerts(filters?: AlertFilters): Promise<Alert[]> {
  requireOrganizationId(filters?.organizationId)
  const results = await repository.listAlerts(filters)
  return results.filter(isAlert)
}

export async function getAlert(id: string, organizationId?: string): Promise<Alert> {
  requireOrganizationId(organizationId)
  const found = await repository.getAlertById(id, organizationId)
  if (!isAlert(found)) {
    throw new AppError(404, 'Alert not found')
  }
  return found
}

export async function updateAlertStatus(
  id: string,
  status: AlertStatus,
  actorId = 'system',
  organizationId?: string,
  note?: string
): Promise<Alert> {
  requireOrganizationId(organizationId)
  if (status === 'dismissed') {
    const current = await getAlert(id, organizationId)
    if (current.severity === 'critical') {
      throw new AppError(400, 'Critical alerts cannot be dismissed — review or escalate instead')
    }
  }
  const updated = await repository.updateAlert(
    id,
    {
      status,
      reviewedBy: actorId,
      reviewedAt: new Date().toISOString(),
    },
    organizationId
  )
  if (!isAlert(updated)) {
    throw new AppError(404, 'Alert not found')
  }
  await auditService.log({
    actorId,
    actionType: 'alert_reviewed',
    entityType: 'alert',
    entityId: id,
    description: note ? `Status set to ${status} — ${note.slice(0, 200)}` : `Status set to ${status}`,
    organizationId,
  })
  return updated
}

export async function getUnreadCriticalCount(organizationId?: string): Promise<number> {
  const alerts = await listAlerts({ severity: 'critical', status: 'active', organizationId })
  return alerts.length
}
