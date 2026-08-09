/**
 * Persistence for the upgraded voice-agent capabilities (migration 017):
 * voice-ordered labs, appointment waitlist, patient feedback, clinical risk
 * scores, and reusable SOAP templates. Thin typed wrapper over the repository.
 */
import { repository } from '../db/repository'

export interface LabOrderInput {
  caseId: string
  organizationId: string
  patientId?: string
  orderedBy: string
  tests: string[]
  priority?: 'stat' | 'urgent' | 'routine'
  notes?: string
  expectedBy?: string
}

export async function createLabOrder(input: LabOrderInput): Promise<Record<string, unknown>> {
  const row = await repository.createLabOrder({
    caseId: input.caseId,
    organizationId: input.organizationId,
    patientId: input.patientId,
    orderedBy: input.orderedBy,
    orderedVia: 'doctor_line',
    tests: input.tests,
    priority: input.priority ?? 'routine',
    status: 'pending',
    notes: input.notes,
    orderedAt: new Date().toISOString(),
    expectedBy: input.expectedBy,
  })
  return row as Record<string, unknown>
}

export async function listLabOrders(
  caseId: string,
  organizationId?: string
): Promise<Array<Record<string, unknown>>> {
  const rows = await repository.listLabOrders({ caseId, organizationId })
  return rows as Array<Record<string, unknown>>
}

export interface WaitlistInput {
  organizationId: string
  patientId?: string
  patientName: string
  patientPhone: string
  specialty: string
  preferredDoctorId?: string
  urgency?: string
  notes?: string
}

export async function addToWaitlist(input: WaitlistInput): Promise<Record<string, unknown>> {
  const row = await repository.addToWaitlist({
    organizationId: input.organizationId,
    patientId: input.patientId,
    patientName: input.patientName,
    patientPhone: input.patientPhone,
    specialty: input.specialty,
    preferredDoctorId: input.preferredDoctorId,
    urgency: input.urgency ?? 'routine',
    addedAt: new Date().toISOString(),
    status: 'waiting',
    notes: input.notes,
  })
  return row as Record<string, unknown>
}

export async function listWaitlist(filters: {
  organizationId?: string
  specialty?: string
  status?: string
  limit?: number
}): Promise<Array<Record<string, unknown>>> {
  const rows = await repository.listWaitlist(filters)
  return rows as Array<Record<string, unknown>>
}

export async function markWaitlistOffered(
  id: string,
  organizationId?: string
): Promise<void> {
  await repository.updateWaitlistEntry(
    id,
    { status: 'offered', notifiedAt: new Date().toISOString() },
    organizationId
  )
}

export interface FeedbackInput {
  organizationId: string
  patientId?: string
  appointmentId?: string
  doctorId?: string
  rating?: number
  wouldRecommend?: boolean
  feedbackText?: string
}

export async function createPatientFeedback(
  input: FeedbackInput
): Promise<Record<string, unknown>> {
  const row = await repository.createPatientFeedback({
    organizationId: input.organizationId,
    patientId: input.patientId,
    appointmentId: input.appointmentId,
    doctorId: input.doctorId,
    rating: input.rating,
    wouldRecommend: input.wouldRecommend,
    feedbackText: input.feedbackText,
    collectedVia: 'setu',
    reviewedByAdmin: false,
  })
  return row as Record<string, unknown>
}

export interface ClinicalScoreInput {
  caseId: string
  organizationId: string
  scoreType: string
  scoreValue: number
  interpretation?: string
  components?: Record<string, unknown>
  calculatedBy?: string
}

export async function saveClinicalScore(
  input: ClinicalScoreInput
): Promise<Record<string, unknown>> {
  const row = await repository.createClinicalScore({
    caseId: input.caseId,
    organizationId: input.organizationId,
    scoreType: input.scoreType,
    scoreValue: input.scoreValue,
    interpretation: input.interpretation,
    components: input.components ?? {},
    calculatedBy: input.calculatedBy ?? 'doctor_line',
  })
  return row as Record<string, unknown>
}

export async function listClinicalScores(
  caseId: string,
  organizationId?: string
): Promise<Array<Record<string, unknown>>> {
  const rows = await repository.listClinicalScores({ caseId, organizationId })
  return rows as Array<Record<string, unknown>>
}

export interface SoapTemplate {
  templateName: string
  specialty: string | null
  condition: string | null
  templateContent: Record<string, unknown>
  isSystemTemplate: boolean
}

export async function listSoapTemplates(
  organizationId?: string,
  templateName?: string
): Promise<SoapTemplate[]> {
  const rows = (await repository.listSoapTemplates({ organizationId, templateName })) as Array<
    Record<string, unknown>
  >
  return rows.map((r) => ({
    templateName: String(r.templateName ?? ''),
    specialty: (r.specialty as string | null) ?? null,
    condition: (r.condition as string | null) ?? null,
    templateContent: (r.templateContent as Record<string, unknown>) ?? {},
    isSystemTemplate: Boolean(r.isSystemTemplate),
  }))
}
