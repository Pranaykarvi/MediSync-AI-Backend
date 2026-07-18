import { repository } from '../db/repository'
import { requireOrganizationId } from '../lib/requireOrganizationId'
import type {
  AccuracyDataPoint,
  AgentDisagreementDataPoint,
  AnalyticsSummary,
  CalibrationDataPoint,
  CaseVolumeDataPoint,
  ConditionPrevalenceDataPoint,
  OverrideAnalysisDataPoint,
} from '../types/analytics'

export async function getAnalyticsSummary(organizationId?: string): Promise<AnalyticsSummary> {
  requireOrganizationId(organizationId)
  const analytics = await repository.getAnalytics(organizationId)
  return analytics.summary as AnalyticsSummary
}

export async function getDiagnosticAccuracy(organizationId?: string): Promise<AccuracyDataPoint[]> {
  requireOrganizationId(organizationId)
  const analytics = await repository.getAnalytics(organizationId)
  return analytics.accuracy as AccuracyDataPoint[]
}

export async function getConfidenceCalibration(organizationId?: string): Promise<CalibrationDataPoint[]> {
  requireOrganizationId(organizationId)
  const analytics = await repository.getAnalytics(organizationId)
  return analytics.calibration as CalibrationDataPoint[]
}

export async function getCaseVolume(organizationId?: string): Promise<CaseVolumeDataPoint[]> {
  requireOrganizationId(organizationId)
  const analytics = await repository.getAnalytics(organizationId)
  return analytics.caseVolume as CaseVolumeDataPoint[]
}

export async function getTopConditions(organizationId?: string): Promise<ConditionPrevalenceDataPoint[]> {
  requireOrganizationId(organizationId)
  const analytics = await repository.getAnalytics(organizationId)
  return analytics.conditions as ConditionPrevalenceDataPoint[]
}

export async function getAgentDisagreement(organizationId?: string): Promise<AgentDisagreementDataPoint[]> {
  requireOrganizationId(organizationId)
  const analytics = await repository.getAnalytics(organizationId)
  return analytics.agentDisagreement as AgentDisagreementDataPoint[]
}

interface CaseWithDifferential {
  department?: string
  differential?: Array<{ doctorDecision?: string; doctorNote?: string }>
}

function hasDifferential(value: unknown): value is CaseWithDifferential {
  return typeof value === 'object' && value !== null
}

export async function getOverrideAnalysis(organizationId?: string): Promise<OverrideAnalysisDataPoint[]> {
  requireOrganizationId(organizationId)
  const cases = (await repository.listCases({ organizationId })).filter(hasDifferential)
  const byDepartment = new Map<string, { decisions: number; overrides: number; note?: string }>()

  for (const c of cases) {
    const department = c.department || 'General Medicine'
    for (const d of c.differential ?? []) {
      const decision = d.doctorDecision
      if (!decision || decision === 'pending') continue
      const entry = byDepartment.get(department) ?? { decisions: 0, overrides: 0 }
      entry.decisions += 1
      if (decision === 'rejected' || decision === 'modified') {
        entry.overrides += 1
        if (d.doctorNote) entry.note = d.doctorNote
      }
      byDepartment.set(department, entry)
    }
  }

  return Array.from(byDepartment.entries())
    .map(([department, { decisions, overrides, note }]) => ({
      department,
      overrideRate: decisions > 0 ? Math.round((overrides / decisions) * 1000) / 10 : 0,
      totalDecisions: decisions,
      topOverrideReason: note ?? 'Clinician judgement',
    }))
    .sort((a, b) => b.overrideRate - a.overrideRate)
}
