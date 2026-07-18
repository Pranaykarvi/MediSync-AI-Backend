import { repository } from '../db/repository'
import * as auditService from './auditService'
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
    throw new Error('Visit not found')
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

export async function captureVitals(
  payload: Record<string, unknown>,
  actorId = 'system',
  organizationId?: string
): Promise<Record<string, unknown>> {
  const orgId = requireOrganizationId(organizationId)
  const entry = { ...payload, recordedAt: new Date().toISOString() }
  await auditService.log({
    actorId,
    actionType: 'community_vitals_captured',
    entityType: 'vitals',
    entityId: String(payload.patientId ?? 'unknown'),
    description: 'Community vitals captured',
    organizationId: orgId,
  })
  return entry
}
