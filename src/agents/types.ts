import type { AgentId } from '../types/agent'

export type { AgentId }

export type AgentStatus = 'idle' | 'queued' | 'running' | 'complete' | 'error'

export interface AgentContext {
  caseId: string
  patientId: string
  clinicalNotes: string
  chiefComplaint: string
  language: string
  vitals: VitalsData | null
  labResults: LabResultData[]
  medications: string[]
  uploadedDocumentIds: string[]
  patientHistory: PatientHistoryData
  district: string
  state: string
}

export interface VitalsData {
  bpSystolic: number | null
  bpDiastolic: number | null
  heartRate: number | null
  respiratoryRate: number | null
  temperatureCelsius: number | null
  spo2: number | null
  weightKg: number | null
  heightCm: number | null
  bmi: number | null
}

export interface LabResultData {
  testName: string
  value: number
  unit: string
  referenceMin: number | null
  referenceMax: number | null
  status: 'normal' | 'low' | 'high' | 'critical'
}

export interface PatientHistoryData {
  chronicConditions: string[]
  allergies: string[]
  pastCaseSummaries: string[]
  age: number
  gender: string
}

export interface AgentResult {
  agentId: AgentId
  status: 'complete' | 'error'
  confidence: number
  summary: string
  rawOutput: Record<string, unknown>
  sourcesUsed: string[]
  errorMessage?: string
  durationMs: number
}

export interface DiagnosisHypothesis {
  rank: number
  diagnosisName: string
  icdCode: string
  confidence: number
  supportingEvidence: EvidenceItem[]
  contradictingFactors: string[]
  recommendedTests: string[]
}

export interface EvidenceItem {
  source: string
  sourceType: 'lab' | 'literature' | 'guideline' | 'vitals' | 'history' | 'imaging'
  qualityLevel: 'high' | 'medium' | 'low'
  excerpt: string
  url?: string
}

export interface DrugWarningItem {
  severity: 'critical' | 'moderate' | 'mild'
  drug1: string
  drug2: string
  description: string
  recommendation: string
}

export const AGENT_WEIGHTS = {
  hypothesis: 0.3,
  lab: 0.25,
  evidence: 0.15,
  temporal: 0.1,
  drug: 0.08,
  imaging: 0.07,
  epidemiological: 0.05,
} as const
