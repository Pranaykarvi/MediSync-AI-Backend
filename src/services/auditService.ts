import { repository } from '../db/repository'
import { logger } from '../lib/logger'
import { requireOrganizationId } from '../lib/requireOrganizationId'
import type { AuditQuery } from '../types/api'

export interface AuditLogEntry {
  actorId: string
  actorName?: string
  actorRole?: string
  actionType: string
  entityType: string
  entityId?: string
  description?: string
  metadata?: Record<string, unknown>
  ipAddress?: string
  userAgent?: string
  organizationId?: string
}

export async function log(entry: AuditLogEntry): Promise<void> {
  try {
    await repository.writeAudit({
      actorId: entry.actorId,
      actorName: entry.actorName,
      actionType: entry.actionType,
      entityType: entry.entityType,
      entityId: entry.entityId,
      details: entry.description,
      metadata: entry.metadata,
      organizationId: entry.organizationId,
    })
  } catch (error) {
    logger.warn('Audit log write failed', {
      actionType: entry.actionType,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

export async function listAudit(
  filters?: AuditQuery,
  organizationId?: string
): Promise<unknown[]> {
  requireOrganizationId(organizationId)
  let results = await repository.listAudit({
    actorId: filters?.actorId,
    actionType: filters?.action ?? filters?.actionType,
    entityId: filters?.entityId,
    entityType: filters?.entityType,
    organizationId,
    limit: filters?.limit ?? 100,
    offset: filters?.offset ?? 0,
  })

  if (filters?.actor) {
    const q = filters.actor.toLowerCase()
    results = results.filter((entry) => {
      const actor = (entry as { actor?: string }).actor ?? ''
      return actor.toLowerCase().includes(q)
    })
  }
  if (filters?.from) {
    results = results.filter((entry) => {
      const ts = (entry as { timestamp?: string }).timestamp ?? ''
      return ts >= filters.from!
    })
  }
  if (filters?.to) {
    results = results.filter((entry) => {
      const ts = (entry as { timestamp?: string }).timestamp ?? ''
      return ts <= filters.to!
    })
  }

  return results
}
