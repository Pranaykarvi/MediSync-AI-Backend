import { repository } from '../db/repository'
import * as auditService from './auditService'
import { AppError } from '../middleware/errorHandler'

export interface TelemedicineSession {
  id: string
  caseId: string
  patientId: string
  patientName: string
  doctorId: string
  doctorName: string
  specialistId?: string
  specialistName?: string
  scheduledAt: string
  status: 'scheduled' | 'active' | 'completed' | 'cancelled'
  duration?: number
  notes?: string
  recordingUrl?: string
}

function isSession(value: unknown): value is TelemedicineSession {
  return typeof value === 'object' && value !== null && 'scheduledAt' in value
}

export async function listSessions(): Promise<TelemedicineSession[]> {
  const results = await repository.listTelemedicineSessions()
  return results.filter(isSession)
}

export async function getSession(id: string): Promise<TelemedicineSession> {
  const found = await repository.getTelemedicineSessionById(id)
  if (!isSession(found)) {
    throw new AppError(404, 'Session not found')
  }
  return found
}

export async function createSession(
  payload: Partial<TelemedicineSession>,
  actorId = 'system'
): Promise<TelemedicineSession> {
  const session: TelemedicineSession = {
    id: `TELE-${Date.now()}`,
    caseId: payload.caseId ?? '',
    patientId: payload.patientId ?? '',
    patientName: payload.patientName ?? '',
    doctorId: payload.doctorId ?? '',
    doctorName: payload.doctorName ?? '',
    scheduledAt: payload.scheduledAt ?? new Date().toISOString(),
    status: payload.status ?? 'scheduled',
    specialistId: payload.specialistId,
    specialistName: payload.specialistName,
    duration: payload.duration,
    notes: payload.notes,
    recordingUrl: payload.recordingUrl,
  }

  await repository.createTelemedicineSession(session as unknown as Record<string, unknown>)
  await auditService.log({
    actorId,
    actionType: 'telemedicine_session_created',
    entityType: 'telemedicine_session',
    entityId: session.id,
    description: 'Telemedicine session scheduled',
  })
  return session
}

export async function updateSession(
  id: string,
  updates: Partial<TelemedicineSession>,
  actorId = 'system'
): Promise<TelemedicineSession> {
  const updated = await repository.updateTelemedicineSession(id, updates as Record<string, unknown>)
  if (!isSession(updated)) {
    throw new AppError(404, 'Session not found')
  }
  await auditService.log({
    actorId,
    actionType: 'telemedicine_session_updated',
    entityType: 'telemedicine_session',
    entityId: id,
    description: 'Telemedicine session updated',
  })
  return updated
}

export async function listSpecialists(): Promise<Array<{ id: string; name: string; specialty: string }>> {
  return [
    { id: 'spec-001', name: 'Dr. Meera Nair', specialty: 'Cardiology' },
    { id: 'spec-002', name: 'Dr. Vikram Singh', specialty: 'Pulmonology' },
    { id: 'spec-003', name: 'Dr. Ananya Patel', specialty: 'Neurology' },
    { id: 'spec-004', name: 'Dr. Ravi Shankar', specialty: 'Infectious Disease' },
  ]
}
