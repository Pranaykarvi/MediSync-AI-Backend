import { repository } from '../db/repository'
import type {
  AccuracyDataPoint,
  AgentDisagreementDataPoint,
  AnalyticsSummary,
  CalibrationDataPoint,
  CaseVolumeDataPoint,
  ConditionPrevalenceDataPoint,
  OverrideAnalysisDataPoint,
} from '../types/analytics'

export async function getAnalyticsSummary(_orgId?: string): Promise<AnalyticsSummary> {
  const analytics = await repository.getAnalytics()
  return analytics.summary as AnalyticsSummary
}

export async function getDiagnosticAccuracy(_orgId?: string): Promise<AccuracyDataPoint[]> {
  const analytics = await repository.getAnalytics()
  return analytics.accuracy as AccuracyDataPoint[]
}

export async function getConfidenceCalibration(_orgId?: string): Promise<CalibrationDataPoint[]> {
  const analytics = await repository.getAnalytics()
  return analytics.calibration as CalibrationDataPoint[]
}

export async function getCaseVolume(_orgId?: string): Promise<CaseVolumeDataPoint[]> {
  const analytics = await repository.getAnalytics()
  return analytics.caseVolume as CaseVolumeDataPoint[]
}

export async function getTopConditions(_orgId?: string): Promise<ConditionPrevalenceDataPoint[]> {
  const analytics = await repository.getAnalytics()
  return analytics.conditions as ConditionPrevalenceDataPoint[]
}

export async function getAgentDisagreement(_orgId?: string): Promise<AgentDisagreementDataPoint[]> {
  const analytics = await repository.getAnalytics()
  return analytics.agentDisagreement as AgentDisagreementDataPoint[]
}

interface CaseWithDifferential {
  department?: string
  differential?: Array<{ doctorDecision?: string; doctorNote?: string }>
}

function hasDifferential(value: unknown): value is CaseWithDifferential {
  return typeof value === 'object' && value !== null
}

export async function getOverrideAnalysis(_orgId?: string): Promise<OverrideAnalysisDataPoint[]> {
  // Computed live from case differentials: a decision counts as an override
  // when the clinician rejected or modified an AI-ranked diagnosis.
  const cases = (await repository.listCases()).filter(hasDifferential)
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
