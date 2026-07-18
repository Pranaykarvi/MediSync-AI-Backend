import { repository } from '../db/repository'
import { requireOrganizationId } from '../lib/requireOrganizationId'
import { logger } from '../lib/logger'
import * as vaultService from './vaultService'

export type HealthRecordEventType =
  | 'intake_call'
  | 'doctor_call'
  | 'case_opened'
  | 'case_closed'
  | 'diagnosis_accepted'
  | 'prescription_issued'
  | 'lab_result_added'
  | 'vitals_recorded'
  | 'document_uploaded'
  | 'vault_indexed'
  | 'alert_triggered'
  | 'specialist_referral'
  | 'follow_up_completed'
  | 'clinical_note_added'

export interface CreateHealthRecordEventParams {
  patientId: string
  organizationId: string
  eventType: HealthRecordEventType
  summary: string
  clinicalData?: Record<string, unknown>
  caseId?: string
  voiceSessionId?: string
  recordedBy?: string
}

export interface HealthRecordEvent {
  id: string
  patientId: string
  organizationId: string
  eventType: HealthRecordEventType
  caseId: string | null
  voiceSessionId: string | null
  summary: string
  clinicalData: Record<string, unknown>
  recordedBy: string | null
  recordedAt: string
  isPineconeIndexed: boolean
}

export interface PatientHealthSummary {
  totalInteractions: number
  lastInteraction: string | null
  diagnosisHistory: Array<{ name: string; icdCode: string; date: string }>
  prescriptionHistory: Array<{ drugs: string[]; date: string }>
  recentSymptoms: string[]
  recentVitals: Record<string, unknown> | null
  alertCount: number
}

function isEvent(value: unknown): value is HealthRecordEvent & Record<string, unknown> {
  return typeof value === 'object' && value !== null && 'eventType' in value
}

/**
 * Single writer for health_record_events — every service that contributes to
 * a patient's longitudinal record calls createEvent(); routes never write
 * events directly. Callers in critical paths fire-and-forget with a .catch.
 */
export async function createEvent(params: CreateHealthRecordEventParams): Promise<string> {
  const orgId = requireOrganizationId(params.organizationId)

  const row = await repository.createHealthRecordEvent({
    patientId: params.patientId,
    organizationId: orgId,
    eventType: params.eventType,
    summary: params.summary,
    clinicalData: params.clinicalData ?? {},
    caseId: params.caseId,
    voiceSessionId: params.voiceSessionId,
    recordedBy: params.recordedBy ?? 'system',
  })

  const eventId = String((row as { id?: unknown }).id ?? '')

  // Index in Pinecone for longitudinal RAG queries — best-effort, never
  // blocks or fails the event write.
  await indexEventInVault(eventId, params)

  return eventId
}

export async function indexEventInVault(
  eventId: string,
  params: CreateHealthRecordEventParams
): Promise<void> {
  try {
    const textToEmbed = [
      `Event type: ${params.eventType}`,
      `Summary: ${params.summary}`,
      params.clinicalData && Object.keys(params.clinicalData).length > 0
        ? `Clinical data: ${JSON.stringify(params.clinicalData)}`
        : '',
    ]
      .filter(Boolean)
      .join('\n')

    await vaultService.embedAndUpsert({
      id: `health-event-${eventId}`,
      text: textToEmbed,
      metadata: {
        organizationId: params.organizationId,
        patientId: params.patientId,
        contentType: 'health_record_event',
        eventType: params.eventType,
        caseId: params.caseId ?? '',
        voiceSessionId: params.voiceSessionId ?? '',
        recordedAt: new Date().toISOString(),
      },
    })

    await repository.markHealthRecordEventIndexed(eventId)
  } catch (err) {
    // Non-fatal — the health record event exists even if indexing fails
    logger.warn('Failed to index health record event in vault', {
      eventId,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

export async function getPatientTimeline(
  patientId: string,
  organizationId: string,
  options?: {
    limit?: number
    offset?: number
    eventTypes?: HealthRecordEventType[]
  }
): Promise<HealthRecordEvent[]> {
  const orgId = requireOrganizationId(organizationId)
  const rows = await repository.listHealthRecordEvents({
    patientId,
    organizationId: orgId,
    eventTypes: options?.eventTypes,
    limit: options?.limit ?? 50,
    offset: options?.offset ?? 0,
  })
  return rows.filter(isEvent)
}

export async function getPatientHealthSummary(
  patientId: string,
  organizationId: string
): Promise<PatientHealthSummary> {
  const orgId = requireOrganizationId(organizationId)
  const events = (
    await repository.listHealthRecordEvents({
      patientId,
      organizationId: orgId,
      limit: 100,
    })
  ).filter(isEvent)

  if (events.length === 0) {
    return {
      totalInteractions: 0,
      lastInteraction: null,
      diagnosisHistory: [],
      prescriptionHistory: [],
      recentSymptoms: [],
      recentVitals: null,
      alertCount: 0,
    }
  }

  const clinical = (e: HealthRecordEvent): Record<string, unknown> =>
    (e.clinicalData ?? {}) as Record<string, unknown>

  const diagnoses = events
    .filter((e) => e.eventType === 'diagnosis_accepted')
    .map((e) => ({
      name: String(clinical(e).diagnosisName ?? ''),
      icdCode: String(clinical(e).icdCode ?? ''),
      date: e.recordedAt,
    }))
    .filter((d) => d.name)

  const prescriptions = events
    .filter((e) => e.eventType === 'prescription_issued')
    .map((e) => {
      const drugs = clinical(e).drugs
      return {
        drugs: Array.isArray(drugs)
          ? drugs.map((d) =>
              typeof d === 'string'
                ? d
                : String((d as { genericName?: string; name?: string }).genericName ?? (d as { name?: string }).name ?? '')
            ).filter(Boolean)
          : [],
        date: e.recordedAt,
      }
    })
    .filter((p) => p.drugs.length > 0)

  const recentVitalsEvent = events.find((e) => e.eventType === 'vitals_recorded')

  const allSymptoms = events
    .filter((e) => e.eventType === 'intake_call' || e.eventType === 'case_opened')
    .flatMap((e) => {
      const symptoms = clinical(e).symptoms
      return Array.isArray(symptoms) ? symptoms.map(String) : []
    })
    .filter(Boolean)

  return {
    totalInteractions: events.length,
    lastInteraction: events[0]?.recordedAt ?? null,
    diagnosisHistory: diagnoses.slice(0, 10),
    prescriptionHistory: prescriptions.slice(0, 5),
    recentSymptoms: [...new Set(allSymptoms)].slice(0, 10),
    recentVitals: recentVitalsEvent ? clinical(recentVitalsEvent) : null,
    alertCount: events.filter((e) => e.eventType === 'alert_triggered').length,
  }
}
