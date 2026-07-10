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
  organizationId?: string
): Promise<Alert> {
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
    description: `Status set to ${status}`,
  })
  return updated
}

export async function getUnreadCriticalCount(organizationId?: string): Promise<number> {
  const alerts = await listAlerts({ severity: 'critical', status: 'active', organizationId })
  return alerts.length
}
