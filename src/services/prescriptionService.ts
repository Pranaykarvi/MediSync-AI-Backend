import { repository } from '../db/repository'
import * as auditService from './auditService'
import * as healthRecordService from './healthRecordService'
import { logger } from '../lib/logger'
import { AppError } from '../middleware/errorHandler'
import { requireOrganizationId } from '../lib/requireOrganizationId'
import type { Prescription, PrescribedDrug } from '../types/prescription'

function isPrescription(value: unknown): value is Prescription {
  return typeof value === 'object' && value !== null && 'drugs' in value
}

export interface CreatePrescriptionInput {
  caseId: string
  patientId: string
  patientName?: string
  doctorId: string
  doctorName: string
  diagnosisName: string
  diagnosisIcdCode: string
  drugs: PrescribedDrug[]
  followUpDays?: number
  notes?: string
  organizationId?: string
}

export async function listPrescriptions(
  filters?: { patientId?: string; status?: string },
  organizationId?: string
): Promise<Prescription[]> {
  requireOrganizationId(organizationId)
  let results = (await repository.listPrescriptions(organizationId)).filter(isPrescription)
  if (filters?.patientId) {
    results = results.filter((p) => p.patientId === filters.patientId)
  }
  if (filters?.status) {
    results = results.filter((p) => p.status === filters.status)
  }
  return results
}

export async function getPrescription(id: string, organizationId?: string): Promise<Prescription> {
  requireOrganizationId(organizationId)
  const found = await repository.getPrescriptionById(id, organizationId)
  if (!isPrescription(found)) {
    throw new AppError(404, 'Prescription not found')
  }
  return found
}

export async function createPrescription(
  input: CreatePrescriptionInput,
  actorId = 'system'
): Promise<Prescription> {
  const organizationId = requireOrganizationId(input.organizationId)
  const id = `RX-${Date.now()}`
  const issuedAt = new Date().toISOString()
  const prescription: Prescription = {
    id,
    caseId: input.caseId,
    patientId: input.patientId,
    patientName: input.patientName ?? 'Patient',
    doctorId: input.doctorId,
    doctorName: input.doctorName,
    diagnosisName: input.diagnosisName,
    diagnosisIcdCode: input.diagnosisIcdCode,
    drugs: input.drugs,
    issuedAt,
    validUntil: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    status: 'active',
    qrCodeData: JSON.stringify({ id, caseId: input.caseId, issuedAt }),
    followUpDays: input.followUpDays,
    notes: input.notes,
  }

  await repository.createPrescription({
    ...(prescription as unknown as Record<string, unknown>),
    organizationId,
  })
  await auditService.log({
    actorId,
    actionType: 'prescription_issued',
    entityType: 'prescription',
    entityId: id,
    description: 'Prescription created',
    organizationId,
  })

  healthRecordService
    .createEvent({
      patientId: prescription.patientId,
      organizationId,
      eventType: 'prescription_issued',
      summary: `Prescription issued by ${prescription.doctorName} for ${prescription.diagnosisName}: ${prescription.drugs
        .map((d) => d.genericName ?? d.brandName)
        .filter(Boolean)
        .join(', ')}`,
      clinicalData: {
        diagnosisName: prescription.diagnosisName,
        diagnosisIcd: prescription.diagnosisIcdCode,
        drugs: prescription.drugs.map((d) => ({
          genericName: d.genericName,
          dosage: d.dosage,
          frequency: d.frequency,
          duration: d.duration,
          isNlem: d.isNlem,
        })),
        doctorName: prescription.doctorName,
      },
      caseId: prescription.caseId,
      recordedBy: prescription.doctorId,
    })
    .catch((err) =>
      logger.warn('Health record event failed: prescription_issued', { err: String(err) })
    )

  return prescription
}
