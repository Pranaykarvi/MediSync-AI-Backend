import * as auditService from '../../services/auditService'
import type { SessionContext } from '../types'
import { ADVISORY_STATEMENT, requireAssignedCase } from './shared'

export interface GetLabResultsInput {
  caseId: string
  panel?: string
}

interface LabEntry {
  name?: string
  testName?: string
  value?: number | string
  unit?: string
  referenceMin?: number
  referenceMax?: number
  refLow?: number
  refHigh?: number
  status?: string
  panel?: string
  recordedAt?: string
}

/**
 * Doctor Line: lab results as a verbal summary — critical values first, then
 * abnormal, normals only when the list is short. Reads the case's labResults
 * JSONB (the live store) and handles both the API shape (name/referenceMin)
 * and the wizard shape (testName/refLow).
 */
export async function getLabResultsHandler(
  input: GetLabResultsInput,
  ctx: SessionContext
): Promise<string> {
  const gate = await requireAssignedCase(input.caseId, ctx, 'unauthorized_lab_access_attempt')
  if (!gate.ok) return gate.denial
  const { caseData } = gate

  let labs = (caseData.labResults ?? []) as LabEntry[]

  if (input.panel) {
    const wanted = input.panel.toLowerCase()
    const filtered = labs.filter((l) => String(l.panel ?? '').toLowerCase() === wanted)
    // Only apply the filter when the case data actually tags panels
    if (filtered.length > 0 || labs.some((l) => l.panel)) {
      labs = filtered
    }
  }

  if (labs.length === 0) {
    const panelText = input.panel ? ` for the ${input.panel} panel` : ''
    return `No lab results are available${panelText} for this case yet.`
  }

  const critical: string[] = []
  const abnormal: string[] = []
  const normal: string[] = []

  for (const lab of labs) {
    const name = String(lab.name ?? lab.testName ?? 'Unknown test')
    const unit = lab.unit ? ` ${lab.unit}` : ''
    const refMin = lab.referenceMin ?? lab.refLow
    const refMax = lab.referenceMax ?? lab.refHigh
    const refText =
      refMin != null && refMax != null ? ` (normal ${refMin} to ${refMax}${unit})` : ''
    const line = `${name}: ${lab.value ?? 'unknown'}${unit}${refText}`

    const status = String(lab.status ?? 'normal')
    if (status === 'critical') critical.push(line)
    else if (status === 'high' || status === 'low' || status === 'abnormal') abnormal.push(line)
    else normal.push(line)
  }

  const lines: string[] = []
  lines.push(`${input.panel ? `${input.panel} results` : 'Lab results'} for this case:`)

  if (critical.length > 0) {
    lines.push(`Critical values — ${critical.join('. ')}.`)
  }
  if (abnormal.length > 0) {
    lines.push(`Abnormal values — ${abnormal.join('. ')}.`)
  }
  if (normal.length > 0 && critical.length + abnormal.length < 3) {
    // Only read normal values when there are few abnormals — avoid a long list
    lines.push(`Within normal range — ${normal.slice(0, 4).join('. ')}.`)
  } else if (normal.length > 0) {
    lines.push(`${normal.length} other values are within normal range.`)
  }

  lines.push(ADVISORY_STATEMENT)

  await auditService.log({
    actorId: ctx.actorId ?? 'unknown',
    actionType: 'lab_results_accessed_via_voice',
    entityType: 'case',
    entityId: input.caseId,
    description: `Doctor accessed lab results via Doctor Line. Panel: ${input.panel ?? 'all'}`,
    organizationId: ctx.organizationId,
    metadata: { panel: input.panel ?? 'all', resultCount: labs.length },
  })

  return lines.join(' ')
}
