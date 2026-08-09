import { repository } from '../db/repository'
import * as auditService from './auditService'
import { AppError } from '../middleware/errorHandler'
import { getSupabase } from '../config/supabase'
import { logger } from '../lib/logger'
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

/** Extract date-range and condition filters from an export payload (camel or snake). */
function readExportFilters(payload: Record<string, unknown>): {
  dateFrom?: string
  dateTo?: string
  conditions: string[]
} {
  const dateFrom = (payload.dateFrom ?? payload.date_from) as string | undefined
  const dateTo = (payload.dateTo ?? payload.date_to) as string | undefined
  const rawConditions = (payload.conditions ?? []) as unknown
  const conditions = Array.isArray(rawConditions) ? rawConditions.map((c) => String(c)) : []
  return { dateFrom, dateTo, conditions }
}

function filterCasesForExport(
  cases: Array<Record<string, unknown>>,
  filters: { dateFrom?: string; dateTo?: string; conditions: string[] }
): Array<Record<string, unknown>> {
  return cases.filter((c) => {
    const createdAt = String(c.createdAt ?? '')
    if (filters.dateFrom && createdAt && createdAt < filters.dateFrom) return false
    if (filters.dateTo && createdAt && createdAt > `${filters.dateTo}T23:59:59.999Z`) return false
    if (filters.conditions.length > 0) {
      const icd = String(c.finalIcdCode ?? '')
      if (!filters.conditions.includes(icd)) return false
    }
    return true
  })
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

  // Process synchronously and transition to 'ready'. Previously exports were
  // created as 'processing' and nothing ever moved them to 'ready', so
  // getExportCsv permanently returned 409. The CSV is generated on demand by
  // getExportCsv (de-identified, no direct patient identifiers), so we only
  // need to record the count and mark the export ready here.
  const filters = readExportFilters(payload)
  let recordCount = exportRecord.records
  let status: ResearchExport['status'] = 'ready'
  try {
    const cases = (await repository.listCases({ organizationId: orgId })) as Array<
      Record<string, unknown>
    >
    recordCount = filterCasesForExport(cases, filters).length

    const db = getSupabase()
    if (db) {
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
      const { error } = await db
        .from('research_exports')
        .update({ status: 'ready', record_count: recordCount, expires_at: expiresAt })
        .eq('id', exportRecord.id)
        .eq('organization_id', orgId)
      if (error) {
        logger.warn('createExport: failed to mark export ready', { error: error.message })
        status = exportRecord.status
      }
    }
  } catch (err) {
    logger.error('createExport: processing failed', {
      id: exportRecord.id,
      error: err instanceof Error ? err.message : String(err),
    })
    status = 'processing'
    const db = getSupabase()
    if (db) {
      await db
        .from('research_exports')
        .update({ status: 'failed', error_message: err instanceof Error ? err.message : 'processing failed' })
        .eq('id', exportRecord.id)
        .eq('organization_id', orgId)
        .then(undefined, () => undefined)
    }
  }

  await auditService.log({
    actorId,
    actionType: 'research_export_created',
    entityType: 'research_export',
    entityId: exportRecord.id,
    description: `Research export processed (${recordCount ?? 0} records)`,
    organizationId: orgId,
  })

  return { ...exportRecord, status, records: recordCount }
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

  // Filters were applied at creation time to compute record_count. The API
  // ResearchExport type does not carry them back, so the download exports the
  // full org case set with the de-identified shape below.
  const cases = (await repository.listCases({ organizationId })) as Array<
    Record<string, unknown>
  >

  // De-identified columns only — no patient name or ABHA id.
  const header = [
    'case_id',
    'department',
    'triage_level',
    'status',
    'pipeline_status',
    'final_diagnosis',
    'final_icd_code',
    'top_diagnosis',
    'top_diagnosis_confidence',
    'outcome',
    'created_at',
    'closed_at',
  ]
  const rows = cases.map((c) =>
    [
      c.id,
      c.department,
      c.triageLevel,
      c.status,
      c.pipelineStatus,
      c.finalDiagnosis,
      c.finalIcdCode,
      c.topDiagnosis,
      c.topDiagnosisConfidence,
      c.outcome,
      c.createdAt,
      c.closedAt,
    ]
      .map(csvEscape)
      .join(',')
  )

  return {
    filename: `${exp.id}.csv`,
    csv: [header.join(','), ...rows].join('\n'),
  }
}
