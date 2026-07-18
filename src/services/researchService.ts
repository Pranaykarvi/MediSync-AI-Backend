import { repository } from '../db/repository'
import * as auditService from './auditService'
import { AppError } from '../middleware/errorHandler'
import { requireOrganizationId } from '../lib/requireOrganizationId'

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

export async function listExports(organizationId?: string): Promise<ResearchExport[]> {
  requireOrganizationId(organizationId)
  const results = await repository.listResearchExports(organizationId)
  return results.filter(isExport)
}

export async function createExport(
  payload: Record<string, unknown>,
  actorId = 'system',
  organizationId?: string
): Promise<ResearchExport> {
  const orgId = requireOrganizationId(organizationId ?? (payload.organizationId as string | undefined))
  const created = await repository.createResearchExport({ ...payload, organizationId: orgId })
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
    organizationId: orgId,
  })

  return exportRecord
}

export async function getExport(id: string, organizationId?: string): Promise<ResearchExport> {
  const exports = await listExports(organizationId)
  const found = exports.find((e) => e.id === id)
  if (!found) {
    throw new AppError(404, 'Export not found')
  }
  return found
}

function csvEscape(value: unknown): string {
  const s = value == null ? '' : String(value)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export async function getExportCsv(
  id: string,
  organizationId?: string
): Promise<{ filename: string; csv: string }> {
  requireOrganizationId(organizationId)
  const exp = await getExport(id, organizationId)
  if (exp.status !== 'ready') {
    throw new AppError(409, 'Export is not ready for download')
  }

  const cases = (await repository.listCases({ organizationId })) as Array<
    Record<string, unknown>
  >

  const header = [
    'case_id',
    'department',
    'triage_level',
    'status',
    'pipeline_status',
    'created_at',
  ]
  const rows = cases.map((c) =>
    [c.id, c.department, c.triageLevel, c.status, c.pipelineStatus, c.createdAt]
      .map(csvEscape)
      .join(',')
  )

  return {
    filename: `${exp.id}.csv`,
    csv: [header.join(','), ...rows].join('\n'),
  }
}
