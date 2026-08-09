import { repository, type PatientFilters } from '../db/repository'
import { AppError } from '../middleware/errorHandler'
import { requireOrganizationId } from '../lib/requireOrganizationId'
import * as auditService from './auditService'
import type { Patient } from '../types/patient'
import type { Vitals, Case } from '../types/case'

function isPatient(value: unknown): value is Patient {
  return typeof value === 'object' && value !== null && 'name' in value
}

function isCase(value: unknown): value is Case {
  return typeof value === 'object' && value !== null && 'patientId' in value
}

export async function listPatients(filters?: PatientFilters): Promise<Patient[]> {
  requireOrganizationId(filters?.organizationId)
  const results = await repository.listPatients(filters)
  return results.filter(isPatient)
}

export async function getPatient(id: string, organizationId?: string): Promise<Patient> {
  requireOrganizationId(organizationId)
  const found = await repository.getPatientById(id, organizationId)
  if (!isPatient(found)) {
    throw new AppError(404, 'Patient not found')
  }
  return found
}

export async function getPatientVitals(patientId: string, organizationId?: string): Promise<Vitals[]> {
  requireOrganizationId(organizationId)
  const cases = (await repository.listCases({ organizationId })).filter(isCase)
  const match = cases.find((c) => c.patientId === patientId)
  return match?.vitals ?? []
}

export async function lookupByAbha(abhaId: string, organizationId?: string): Promise<Patient | null> {
  requireOrganizationId(organizationId)
  const found = await repository.getPatientByAbhaId(abhaId, organizationId)
  return isPatient(found) ? found : null
}

function inferDateOfBirth(dob?: string, age?: number): string {
  if (dob) return dob
  if (age && age > 0) {
    const year = new Date().getFullYear() - age
    return `${year}-07-01`
  }
  return '1900-01-01'
}

export async function createPatient(
  payload: Partial<Patient>,
  actorId = 'system'
): Promise<Patient> {
  const organizationId = requireOrganizationId(payload.organizationId)
  const id = `PAT-${String(Date.now()).slice(-6)}`
  const now = new Date().toISOString()
  const patient: Patient = {
    id,
    name: payload.name ?? 'Unknown',
    age: payload.age ?? 0,
    gender: payload.gender ?? 'other',
    abhaId: payload.abhaId,
    contact: payload.contact ?? '',
    dateOfBirth: inferDateOfBirth(payload.dateOfBirth, payload.age),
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
    organizationId,
    registeredBy: actorId,
  }
  const created = await repository.createPatient(patient as unknown as Record<string, unknown>)
  const result = isPatient(created) ? created : patient
  await auditService.log({
    actorId,
    actionType: 'patient_created',
    entityType: 'patient',
    entityId: result.id,
    description: 'Patient record created',
    organizationId,
  })
  return result
}

export async function updatePatient(
  id: string,
  updates: Partial<Patient>,
  actorId = 'system',
  organizationId?: string
): Promise<Patient> {
  const orgId = requireOrganizationId(organizationId)
  const updated = await repository.updatePatient(id, updates as Record<string, unknown>, organizationId)
  if (!isPatient(updated)) {
    throw new AppError(404, 'Patient not found')
  }
  await auditService.log({
    actorId,
    actionType: 'patient_updated',
    entityType: 'patient',
    entityId: id,
    description: `Patient record updated (${Object.keys(updates).join(', ') || 'no fields'})`,
    organizationId: orgId,
  })
  return updated
}

export async function getPatientCases(patientId: string, organizationId?: string): Promise<Case[]> {
  requireOrganizationId(organizationId)
  const cases = (await repository.listCases({ organizationId })).filter(isCase)
  return cases.filter((c) => c.patientId === patientId)
}

export async function getPatientPrescriptions(patientId: string, organizationId?: string): Promise<unknown[]> {
  requireOrganizationId(organizationId)
  const prescriptions = await repository.listPrescriptions(organizationId)
  return prescriptions.filter(
    (p) => typeof p === 'object' && p !== null && 'patientId' in p && p.patientId === patientId
  )
}
