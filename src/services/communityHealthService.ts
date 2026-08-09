import { repository } from '../db/repository'
import * as auditService from './auditService'
import { AppError } from '../middleware/errorHandler'
import { getSupabase } from '../config/supabase'
import { logger } from '../lib/logger'
import { requireOrganizationId } from '../lib/requireOrganizationId'

export interface CommunityPatient {
  id: string
  name: string
  abhaId?: string
  village: string
  lastVisit: string
  riskLevel: string
}

export interface HomeVisit {
  id: string
  patientId: string
  patientName: string
  scheduledAt: string
  status: string
  purpose: string
}

export interface Referral {
  id: string
  patientId: string
  patientName: string
  facility: string
  reason: string
  status: string
  createdAt: string
}

export interface CommunityDashboard {
  patients: CommunityPatient[]
  homeVisits: HomeVisit[]
  referrals: Referral[]
}

export async function getDashboard(organizationId?: string): Promise<CommunityDashboard> {
  requireOrganizationId(organizationId)
  const data = await repository.getCommunityHealth(organizationId)
  return {
    patients: data.patients as CommunityPatient[],
    homeVisits: data.homeVisits as HomeVisit[],
    referrals: data.referrals as Referral[],
  }
}

export async function scheduleVisit(
  payload: Partial<HomeVisit>,
  actorId = 'system',
  organizationId?: string
): Promise<HomeVisit> {
  const orgId = requireOrganizationId(organizationId)
  const visit = (await repository.createCommunityVisit({
    patientId: payload.patientId ?? '',
    patientName: payload.patientName ?? '',
    scheduledAt: payload.scheduledAt ?? new Date().toISOString(),
    status: payload.status ?? 'scheduled',
    purpose: payload.purpose ?? 'Visit',
    organizationId: orgId,
  })) as HomeVisit
  await auditService.log({
    actorId,
    actionType: 'community_visit_scheduled',
    entityType: 'home_visit',
    entityId: visit.id,
    description: visit.purpose,
    organizationId: orgId,
  })
  return visit
}

export async function createReferral(
  payload: Partial<Referral>,
  actorId = 'system',
  organizationId?: string
): Promise<Referral> {
  const orgId = requireOrganizationId(organizationId)
  const referral = (await repository.createCommunityReferral({
    patientId: payload.patientId ?? '',
    patientName: payload.patientName ?? '',
    facility: payload.facility ?? '',
    reason: payload.reason ?? '',
    status: payload.status ?? 'pending',
    organizationId: orgId,
  })) as Referral
  await auditService.log({
    actorId,
    actionType: 'community_referral_created',
    entityType: 'referral',
    entityId: referral.id,
    description: referral.reason,
    organizationId: orgId,
  })
  return referral
}

export interface CompleteVisitPayload {
  notes?: string
  vitalsRecorded?: boolean
  vitals?: Record<string, unknown>
}

export async function completeVisit(
  visitId: string,
  payload: CompleteVisitPayload,
  actorId = 'system',
  organizationId?: string
): Promise<HomeVisit> {
  const orgId = requireOrganizationId(organizationId)
  const updated = await repository.updateCommunityVisit(
    visitId,
    {
      status: 'completed',
      completedAt: new Date().toISOString(),
      notes: payload.notes,
      vitalsRecorded: payload.vitalsRecorded ?? Boolean(payload.vitals),
    },
    orgId
  )
  if (!updated) {
    throw new AppError(404, 'Visit not found', 'VISIT_NOT_FOUND')
  }
  if (payload.vitals && Object.keys(payload.vitals).length > 0) {
    await captureVitals(
      { ...payload.vitals, patientId: (updated as HomeVisit).patientId },
      actorId,
      orgId
    )
  }
  await auditService.log({
    actorId,
    actionType: 'community_visit_completed',
    entityType: 'home_visit',
    entityId: visitId,
    description: payload.notes ? `Completed — ${payload.notes.slice(0, 120)}` : 'Visit completed',
    organizationId: orgId,
  })
  return updated as HomeVisit
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export async function captureVitals(
  payload: Record<string, unknown>,
  actorId = 'system',
  organizationId?: string
): Promise<Record<string, unknown>> {
  const orgId = requireOrganizationId(organizationId)
  const recordedAt = new Date().toISOString()
  const entry = { ...payload, recordedAt }
  const { patientId, patientName, visitId, notes, ...measurements } = payload

  // Persist into the first-class community_vitals table (migration 016). Community
  // patients use TEXT ids, so these cannot live in the clinical `vitals` table
  // (its patient_id is a UUID FK to patients). Insert is best-effort: if the DB
  // or table is unavailable we still record the measurements in the audit trail.
  const db = getSupabase()
  if (db) {
    const { error } = await db.from('community_vitals').insert({
      community_patient_id: String(patientId ?? 'unknown'),
      organization_id: orgId,
      visit_id: (visitId as string) ?? null,
      bp_systolic: num(measurements.bpSystolic ?? measurements.bp_systolic),
      bp_diastolic: num(measurements.bpDiastolic ?? measurements.bp_diastolic),
      heart_rate: num(measurements.heartRate ?? measurements.heart_rate),
      temperature_c: num(measurements.temperatureC ?? measurements.temperature_c),
      spo2: num(measurements.spo2),
      weight_kg: num(measurements.weightKg ?? measurements.weight_kg),
      height_cm: num(measurements.heightCm ?? measurements.height_cm),
      recorded_by: actorId,
      recorded_at: recordedAt,
      notes: (notes as string) ?? null,
    })
    if (error) {
      logger.warn('captureVitals: community_vitals insert failed (recording to audit only)', {
        error: error.message,
      })
    }
  }

  await auditService.log({
    actorId,
    actionType: 'vitals_recorded',
    entityType: 'community_patient',
    entityId: String(patientId ?? 'unknown'),
    description: `Community vitals recorded${patientName ? ` for ${String(patientName)}` : ''}`,
    metadata: { patientId, patientName, recordedAt, vitals: measurements },
    organizationId: orgId,
  })
  return entry
}
