import { repository, type PatientFilters } from '../db/repository'
import { AppError } from '../middleware/errorHandler'
import type { Patient } from '../types/patient'
import type { Vitals, Case } from '../types/case'

function isPatient(value: unknown): value is Patient {
  return typeof value === 'object' && value !== null && 'name' in value
}

function isCase(value: unknown): value is Case {
  return typeof value === 'object' && value !== null && 'patientId' in value
}

export async function listPatients(filters?: PatientFilters): Promise<Patient[]> {
  const results = await repository.listPatients(filters)
  return results.filter(isPatient)
}

export async function getPatient(id: string, organizationId?: string): Promise<Patient> {
  const found = await repository.getPatientById(id, organizationId)
  if (!isPatient(found)) {
    throw new AppError(404, 'Patient not found')
  }
  return found
}

export async function getPatientVitals(patientId: string, organizationId?: string): Promise<Vitals[]> {
  const cases = (await repository.listCases({ organizationId })).filter(isCase)
  const match = cases.find((c) => c.patientId === patientId)
  return match?.vitals ?? []
}

export async function lookupByAbha(abhaId: string, organizationId?: string): Promise<Patient | null> {
  const found = await repository.getPatientByAbhaId(abhaId, organizationId)
  return isPatient(found) ? found : null
}

export async function createPatient(
  payload: Partial<Patient>,
  _actorId = 'system'
): Promise<Patient> {
  const id = `PAT-${String(Date.now()).slice(-6)}`
  const now = new Date().toISOString()
  const patient: Patient = {
    id,
    name: payload.name ?? 'Unknown',
    age: payload.age ?? 0,
    gender: payload.gender ?? 'other',
    abhaId: payload.abhaId,
    contact: payload.contact ?? '',
    dateOfBirth: payload.dateOfBirth ?? '',
    language: payload.language ?? 'en-IN',
    bloodGroup: payload.bloodGroup ?? '',
    location: payload.location ?? {
      district: '',
      state: '',
      pincode: '',
      tier: 'urban',
    },
    chronicConditions: payload.chronicConditions ?? [],
    allergies: payload.allergies ?? [],
    totalCases: 0,
    lastVisit: now,
    registeredAt: now,
  }
  const created = await repository.createPatient(patient as unknown as Record<string, unknown>)
  return isPatient(created) ? created : patient
}

export async function updatePatient(
  id: string,
  updates: Partial<Patient>,
  _actorId = 'system',
  organizationId?: string
): Promise<Patient> {
  const updated = await repository.updatePatient(id, updates as Record<string, unknown>, organizationId)
  if (!isPatient(updated)) {
    throw new AppError(404, 'Patient not found')
  }
  return updated
}

export async function getPatientCases(patientId: string, organizationId?: string): Promise<Case[]> {
  const cases = (await repository.listCases({ organizationId })).filter(isCase)
  return cases.filter((c) => c.patientId === patientId)
}

export async function getPatientPrescriptions(patientId: string, organizationId?: string): Promise<unknown[]> {
  const prescriptions = await repository.listPrescriptions(organizationId)
  return prescriptions.filter(
    (p) => typeof p === 'object' && p !== null && 'patientId' in p && p.patientId === patientId
  )
}
