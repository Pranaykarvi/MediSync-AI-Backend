import { repository } from '../db/repository'
import type { PlatformActionType } from '../types/org'
import { logger } from '../lib/logger'

export interface PlatformAuditInput {
  actorClerkId: string
  actionType: PlatformActionType
  targetOrganizationId?: string
  description?: string
  metadata?: Record<string, unknown>
}

export async function logPlatform(entry: PlatformAuditInput): Promise<void> {
  try {
    await repository.writePlatformAudit(entry)
  } catch (err) {
    logger.warn('Failed to write platform audit log', { err, entry })
  }
}

export async function listPlatformAudit(filters?: {
  limit?: number
  offset?: number
}): Promise<unknown[]> {
  return repository.listPlatformAudit(filters)
}
