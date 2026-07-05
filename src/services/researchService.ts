import { repository } from '../db/repository'
import * as auditService from './auditService'
import { AppError } from '../middleware/errorHandler'

export interface ResearchExport {
  id: string
  status: 'processing' | 'ready' | 'expired'
  createdAt: string
  records: number | null
  format?: string
  parameters?: string
}

function isExport(value: unknown): value is ResearchExport {
  return typeof value === 'object' && value !== null && 'status' in value
}

export async function listExports(): Promise<ResearchExport[]> {
  const results = await repository.listResearchExports()
  return results.filter(isExport)
}

export async function createExport(
  payload: Record<string, unknown>,
  actorId = 'system'
): Promise<ResearchExport> {
  const created = await repository.createResearchExport(payload)
  const exportRecord = isExport(created)
    ? created
    : ({
        id: `EXP-${Date.now()}`,
        status: 'processing',
        createdAt: new Date().toISOString(),
        records: null,
        format: String(payload.format ?? 'csv'),
        parameters: String(payload.parameters ?? 'Custom export'),
      } satisfies ResearchExport)

  await auditService.log({
    actorId,
    actionType: 'research_export_created',
    entityType: 'research_export',
    entityId: exportRecord.id,
    description: 'Research export queued',
  })

  return exportRecord
}

export async function getExport(id: string): Promise<ResearchExport> {
  const exports = await listExports()
  const found = exports.find((e) => e.id === id)
  if (!found) {
    throw new AppError(404, 'Export not found')
  }
  return found
}

export async function getExportDownload(id: string): Promise<{ url: string; format: string }> {
  const exp = await getExport(id)
  return {
    url: `/api/v1/research/exports/${id}/download`,
    format: exp.format ?? 'csv',
  }
}
