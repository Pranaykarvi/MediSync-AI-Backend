import { repository } from '../db/repository'
import * as auditService from './auditService'
import { requireOrganizationId } from '../lib/requireOrganizationId'
import { AppError } from '../middleware/errorHandler'

export interface ReceptionQueueEntry {
  id: string
  organizationId: string
  voiceSessionId: string
  patientId: string | null
  patientName: string | null
  chiefComplaint: string | null
  urgencyLevel: 'routine' | 'urgent' | 'critical' | null
  urgencyReason: string | null
  liveTranscript: string
  suggestedDoctors: Array<Record<string, unknown>>
  extractedSymptoms: string[]
  extractedMedications: string[]
  status: 'active' | 'completed' | 'transferred' | 'abandoned'
  callStartedAt: string
  callEndedAt: string | null
  assignedToDoctorId: string | null
}

function isEntry(value: unknown): value is ReceptionQueueEntry {
  return typeof value === 'object' && value !== null && 'voiceSessionId' in value
}

const URGENCY_RANK: Record<string, number> = { critical: 0, urgent: 1, routine: 2 }

/** Active calls, critical first, then urgent, then routine, then most recent. */
export async function listActiveQueue(organizationId?: string): Promise<ReceptionQueueEntry[]> {
  const orgId = requireOrganizationId(organizationId)
  const rows = (
    await repository.listReceptionQueue({ organizationId: orgId, statuses: ['active'] })
  ).filter(isEntry)

  return rows.sort((a, b) => {
    const byUrgency =
      (URGENCY_RANK[a.urgencyLevel ?? 'routine'] ?? 2) -
      (URGENCY_RANK[b.urgencyLevel ?? 'routine'] ?? 2)
    if (byUrgency !== 0) return byUrgency
    return new Date(a.callStartedAt).getTime() - new Date(b.callStartedAt).getTime()
  })
}

export async function getQueueEntry(
  id: string,
  organizationId?: string
): Promise<ReceptionQueueEntry & { transcript: unknown[] }> {
  const orgId = requireOrganizationId(organizationId)
  const entry = await repository.getReceptionQueueById(id, orgId)
  if (!isEntry(entry)) {
    throw new AppError(404, 'Reception queue entry not found')
  }

  // Live transcript comes from the voice session while the call is active;
  // the queue row's live_transcript snapshot is written at completion.
  let transcript: unknown[] = []
  const sessionRaw = await repository.getVoiceSessionById(entry.voiceSessionId, orgId)
  if (sessionRaw && typeof sessionRaw === 'object') {
    const t = (sessionRaw as { transcript?: unknown[] }).transcript
    if (Array.isArray(t)) transcript = t
  }

  return { ...entry, transcript }
}

export async function assignDoctorToQueueEntry(
  id: string,
  doctorId: string,
  doctorName: string,
  actorId: string,
  organizationId?: string
): Promise<ReceptionQueueEntry> {
  const orgId = requireOrganizationId(organizationId)
  const updated = await repository.updateReceptionQueueById(
    id,
    { assignedToDoctorId: doctorId },
    orgId
  )
  if (!isEntry(updated)) {
    throw new AppError(404, 'Reception queue entry not found')
  }

  await auditService.log({
    actorId,
    actionType: 'reception_doctor_assigned',
    entityType: 'reception_queue',
    entityId: id,
    description: `Receptionist assigned intake call to ${doctorName} (${doctorId})`,
    organizationId: orgId,
    metadata: { doctorId, doctorName, voiceSessionId: updated.voiceSessionId },
  })

  return updated
}

export async function updateQueueEntry(
  id: string,
  updates: { urgencyLevel?: 'routine' | 'urgent' | 'critical'; urgencyReason?: string; status?: 'completed' },
  actorId: string,
  organizationId?: string
): Promise<ReceptionQueueEntry> {
  const orgId = requireOrganizationId(organizationId)
  const patch: Record<string, unknown> = {}
  if (updates.urgencyLevel) {
    patch.urgencyLevel = updates.urgencyLevel
    patch.urgencyReason = updates.urgencyReason ?? 'Manually updated by reception'
  }
  if (updates.status === 'completed') {
    patch.status = 'completed'
    patch.callEndedAt = new Date().toISOString()
  }

  const updated = await repository.updateReceptionQueueById(id, patch, orgId)
  if (!isEntry(updated)) {
    throw new AppError(404, 'Reception queue entry not found')
  }

  await auditService.log({
    actorId,
    actionType: 'reception_queue_updated',
    entityType: 'reception_queue',
    entityId: id,
    description: `Reception queue entry updated: ${Object.keys(patch).join(', ')}`,
    organizationId: orgId,
  })

  return updated
}

export async function listQueueHistory(
  organizationId?: string,
  options?: { date?: string; limit?: number; offset?: number }
): Promise<ReceptionQueueEntry[]> {
  const orgId = requireOrganizationId(organizationId)
  const date = options?.date ?? new Date().toISOString().slice(0, 10)
  return (
    await repository.listReceptionQueue({
      organizationId: orgId,
      statuses: ['completed', 'abandoned', 'transferred'],
      date,
      limit: options?.limit ?? 50,
      offset: options?.offset ?? 0,
    })
  ).filter(isEntry)
}
