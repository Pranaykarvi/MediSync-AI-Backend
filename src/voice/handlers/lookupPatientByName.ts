import { repository } from '../../db/repository'
import * as auditService from '../../services/auditService'
import { requireOrganizationId } from '../../lib/requireOrganizationId'
import type { PatientSearchResult } from '../../types/patient'
import type { SessionContext } from '../types'

export interface LookupPatientByNameInput {
  name: string
  dateOfBirth?: string
  abhaId?: string
}

const IST = 'Asia/Kolkata'

interface PatientRow {
  id?: string
  name?: string
  dateOfBirth?: string
  gender?: string
  chronicConditions?: string[]
  abhaId?: string
  age?: number
}

function toSearchResult(row: PatientRow): PatientSearchResult {
  return {
    id: String(row.id ?? ''),
    name: String(row.name ?? 'Unknown'),
    dateOfBirth: row.dateOfBirth ?? null,
    gender: row.gender ?? null,
    chronicConditions: row.chronicConditions ?? [],
    abhaId: row.abhaId ?? null,
    age: typeof row.age === 'number' ? row.age : null,
  }
}

function formatDob(dateOfBirth: string | null): string {
  if (!dateOfBirth) return 'date of birth not on record'
  return new Date(dateOfBirth).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: IST,
  })
}

function formatPatientResult(patients: PatientSearchResult[]): string {
  if (patients.length === 1) {
    const p = patients[0]!
    const conditions = p.chronicConditions.length
      ? ` Known conditions: ${p.chronicConditions.join(', ')}.`
      : ''
    return `Found one patient: ${p.name}, ${p.age ?? 'age unknown'}, ${p.gender ?? ''}, date of birth ${formatDob(p.dateOfBirth)}.${conditions} Patient ID is on record. Shall I proceed with booking for this patient?`
  }

  const lines = [
    `I found ${patients.length} patients matching that name. Please confirm which one:`,
  ]
  patients.forEach((p, i) => {
    lines.push(`Option ${i + 1}: ${p.name}, ${p.age ?? 'age unknown'}, ${formatDob(p.dateOfBirth)}.`)
  })
  lines.push('Which number matches your patient?')
  return lines.join(' ')
}

/**
 * Setu: find an existing patient's record before booking. Uses the existing
 * org-scoped repository search (ilike on name / ABHA ID) — demographics only,
 * never clinical data. Every search is audit-logged to help spot duplicate
 * records.
 */
export async function lookupPatientByNameHandler(
  input: LookupPatientByNameInput,
  ctx: SessionContext
): Promise<string> {
  if (!input.name || input.name.trim().length < 2) {
    return "I need at least a name to search for a patient. Could you please tell me the patient's full name?"
  }

  const orgId = requireOrganizationId(ctx.organizationId)

  const logSearch = async (resultCount: number) => {
    await auditService.log({
      actorId: ctx.actorId ?? 'voice_agent_setu',
      actionType: 'patient_name_search_via_voice',
      entityType: 'patient',
      description: `Setu searched for patient by name. Results: ${resultCount}`,
      organizationId: orgId,
      metadata: {
        searchName: input.name,
        resultCount,
        usedAbhaId: Boolean(input.abhaId),
        usedDob: Boolean(input.dateOfBirth),
      },
    })
  }

  // 1. ABHA ID gives an exact lookup — try it first
  if (input.abhaId) {
    const byAbhaRaw = await repository.getPatientByAbhaId(input.abhaId, orgId)
    if (byAbhaRaw && typeof byAbhaRaw === 'object') {
      await logSearch(1)
      return formatPatientResult([toSearchResult(byAbhaRaw as PatientRow)])
    }
  }

  // 2. Org-scoped case-insensitive name search (repository ilike on name/abha)
  const rows = (await repository.listPatients({
    search: input.name.trim(),
    organizationId: orgId,
  })) as PatientRow[]

  let patients = rows.slice(0, 5).map(toSearchResult)

  if (patients.length === 0) {
    await logSearch(0)
    return `I could not find any patient named ${input.name} in this facility's records. They may be a new patient — would you like me to proceed with creating a new record?`
  }

  // 3. Narrow with date of birth when it uniquely identifies one match
  if (input.dateOfBirth && patients.length > 1) {
    const matched = patients.filter((p) => p.dateOfBirth === input.dateOfBirth)
    if (matched.length === 1) {
      patients = matched
    }
  }

  await logSearch(patients.length)
  return formatPatientResult(patients)
}
