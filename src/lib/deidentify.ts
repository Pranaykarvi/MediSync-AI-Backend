import { createHash } from 'node:crypto'
import { env } from '../config/env'

export interface CaseData {
  id: string
  patientId: string
  patientName?: string
  abhaId?: string
  contact?: string
  email?: string
  dateOfBirth?: string
  gender?: string
  district?: string
  state?: string
  pincode?: string
  chiefComplaint?: string
  clinicalNotes?: string
  finalDiagnosis?: string
  finalIcdCode?: string
  outcome?: string
  chronicConditions?: string[]
  triageLevel?: string
  status?: string
  createdAt?: string
}

export interface DeidentifiedCase {
  caseIdHash: string
  patientIdHash: string
  ageGroup: string
  gender: string | null
  district: string | null
  state: string | null
  chiefComplaintCategory: string | null
  chronicConditions: string[]
  triageLevel: string | null
  status: string | null
  finalDiagnosis: string | null
  finalIcdCode: string | null
  outcome: string | null
  createdAtMonth: string | null
}

function hashId(id: string): string {
  return createHash('sha256')
    .update(`${id}:${env.DEIDENTIFY_SALT}`)
    .digest('hex')
    .slice(0, 16)
}

function toAgeGroup(dateOfBirth?: string): string {
  if (!dateOfBirth) return 'unknown'
  const dob = new Date(dateOfBirth)
  if (Number.isNaN(dob.getTime())) return 'unknown'
  const age = Math.floor((Date.now() - dob.getTime()) / (365.25 * 24 * 60 * 60 * 1000))
  if (age < 18) return '0-17'
  if (age < 30) return '18-29'
  if (age < 45) return '30-44'
  if (age < 60) return '45-59'
  if (age < 75) return '60-74'
  return '75+'
}

function toMonthBucket(isoDate?: string): string | null {
  if (!isoDate) return null
  const d = new Date(isoDate)
  if (Number.isNaN(d.getTime())) return null
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export function deidentifyCase(caseData: CaseData): DeidentifiedCase {
  return {
    caseIdHash: hashId(caseData.id),
    patientIdHash: hashId(caseData.patientId),
    ageGroup: toAgeGroup(caseData.dateOfBirth),
    gender: caseData.gender ?? null,
    district: caseData.district ?? null,
    state: caseData.state ?? null,
    chiefComplaintCategory: caseData.chiefComplaint
      ? caseData.chiefComplaint.slice(0, 50)
      : null,
    chronicConditions: caseData.chronicConditions ?? [],
    triageLevel: caseData.triageLevel ?? null,
    status: caseData.status ?? null,
    finalDiagnosis: caseData.finalDiagnosis ?? null,
    finalIcdCode: caseData.finalIcdCode ?? null,
    outcome: caseData.outcome ?? null,
    createdAtMonth: toMonthBucket(caseData.createdAt),
  }
}
