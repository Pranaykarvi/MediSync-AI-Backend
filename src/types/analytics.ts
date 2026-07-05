export interface AccuracyDataPoint {
  date: string
  top1Accuracy: number
  top3Accuracy: number
  caseCount: number
}

export interface CalibrationDataPoint {
  predictedConfidence: number
  actualAccuracy: number
  sampleSize: number
}

export interface AgentDisagreementDataPoint {
  department: string
  disagreementRate: number
  totalCases: number
}

export interface CaseVolumeDataPoint {
  date: string
  hour: number
  count: number
}

export interface ConditionPrevalenceDataPoint {
  condition: string
  count: number
  percentage: number
}

export interface AnalyticsSummary {
  totalCasesThisMonth: number
  avgConfidenceScore: number
  top1AccuracyThisMonth: number
  doctorOverrideRate: number
  criticalAlertsToday: number
  pipelineAvgDurationMs: number
}

export interface OverrideAnalysisDataPoint {
  department: string
  overrideRate: number
  totalDecisions: number
  topOverrideReason: string
}
