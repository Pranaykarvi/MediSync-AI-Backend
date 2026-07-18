import { repository } from '../db/repository'
import * as auditService from './auditService'
import { AppError } from '../middleware/errorHandler'
import { requireOrganizationId } from '../lib/requireOrganizationId'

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

export async function listSessions(organizationId?: string): Promise<TelemedicineSession[]> {
  requireOrganizationId(organizationId)
  const results = await repository.listTelemedicineSessions(organizationId)
  return results.filter(isSession)
}

export async function getSession(id: string, organizationId?: string): Promise<TelemedicineSession> {
  requireOrganizationId(organizationId)
  const found = await repository.getTelemedicineSessionById(id, organizationId)
  if (!isSession(found)) {
    throw new AppError(404, 'Session not found')
  }
  return found
}

export async function createSession(
  payload: Partial<TelemedicineSession> & { organizationId?: string },
  actorId = 'system'
): Promise<TelemedicineSession> {
  const organizationId = requireOrganizationId(payload.organizationId)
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

  await repository.createTelemedicineSession({
    ...(session as unknown as Record<string, unknown>),
    organizationId,
  })
  await auditService.log({
    actorId,
    actionType: 'telemedicine_session_created',
    entityType: 'telemedicine_session',
    entityId: session.id,
    description: 'Telemedicine session scheduled',
    organizationId,
  })
  return session
}

export async function updateSession(
  id: string,
  updates: Partial<TelemedicineSession>,
  actorId = 'system',
  organizationId?: string
): Promise<TelemedicineSession> {
  requireOrganizationId(organizationId)
  const updated = await repository.updateTelemedicineSession(
    id,
    updates as Record<string, unknown>,
    organizationId
  )
  if (!isSession(updated)) {
    throw new AppError(404, 'Session not found')
  }
  await auditService.log({
    actorId,
    actionType: 'telemedicine_session_updated',
    entityType: 'telemedicine_session',
    entityId: id,
    description: 'Telemedicine session updated',
    organizationId,
  })
  return updated
}

interface SpecialistUser {
  id: string
  name: string
  specialty?: string
  role?: string
  isActive?: boolean
}

function isSpecialistUser(value: unknown): value is SpecialistUser {
  return typeof value === 'object' && value !== null && 'name' in value
}

export async function listSpecialists(
  organizationId?: string
): Promise<Array<{ id: string; name: string; specialty: string }>> {
  requireOrganizationId(organizationId)
  const users = (await repository.listUsers(organizationId)).filter(isSpecialistUser)
  return users
    .filter((u) => u.isActive !== false && (u.specialty || u.role === 'specialist'))
    .map((u) => ({
      id: u.id,
      name: u.name,
      specialty: u.specialty ?? 'General Medicine',
    }))
}
