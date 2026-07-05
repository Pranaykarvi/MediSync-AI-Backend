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

export async function getOverrideAnalysis(_orgId?: string): Promise<OverrideAnalysisDataPoint[]> {
  const summary = await getAnalyticsSummary(_orgId)
  return [
    {
      department: 'General Medicine',
      overrideRate: summary.doctorOverrideRate,
      totalDecisions: 42,
      topOverrideReason: 'Clinical intuition differs from AI ranking',
    },
    {
      department: 'Pulmonology',
      overrideRate: 12.5,
      totalDecisions: 16,
      topOverrideReason: 'Comorbidity not captured in initial differential',
    },
    {
      department: 'Obstetrics',
      overrideRate: 8.0,
      totalDecisions: 25,
      topOverrideReason: 'Guideline update not yet in knowledge base',
    },
  ]
}
