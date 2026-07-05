import { repository } from '../db/repository'
import * as auditService from './auditService'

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

export async function getDashboard(): Promise<CommunityDashboard> {
  const data = await repository.getCommunityHealth()
  return {
    patients: data.patients as CommunityPatient[],
    homeVisits: data.homeVisits as HomeVisit[],
    referrals: data.referrals as Referral[],
  }
}

export async function scheduleVisit(payload: Partial<HomeVisit>, actorId = 'system'): Promise<HomeVisit> {
  const visit = (await repository.createCommunityVisit({
    patientId: payload.patientId ?? '',
    patientName: payload.patientName ?? '',
    scheduledAt: payload.scheduledAt ?? new Date().toISOString(),
    status: payload.status ?? 'scheduled',
    purpose: payload.purpose ?? 'Visit',
  })) as HomeVisit
  await auditService.log({
    actorId,
    actionType: 'community_visit_scheduled',
    entityType: 'home_visit',
    entityId: visit.id,
    description: visit.purpose,
  })
  return visit
}

export async function createReferral(payload: Partial<Referral>, actorId = 'system'): Promise<Referral> {
  const referral = (await repository.createCommunityReferral({
    patientId: payload.patientId ?? '',
    patientName: payload.patientName ?? '',
    facility: payload.facility ?? '',
    reason: payload.reason ?? '',
    status: payload.status ?? 'pending',
  })) as Referral
  await auditService.log({
    actorId,
    actionType: 'community_referral_created',
    entityType: 'referral',
    entityId: referral.id,
    description: referral.reason,
  })
  return referral
}

export async function captureVitals(
  payload: Record<string, unknown>,
  actorId = 'system'
): Promise<Record<string, unknown>> {
  const entry = { ...payload, recordedAt: new Date().toISOString() }
  await auditService.log({
    actorId,
    actionType: 'community_vitals_captured',
    entityType: 'vitals',
    entityId: String(payload.patientId ?? 'unknown'),
    description: 'Community vitals captured',
  })
  return entry
}
