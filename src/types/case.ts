import type { AgentOutput } from './agent'

export type CaseStatus = 'active' | 'closed' | 'pending_review' | 'critical'
export type TriageLevel = 'green' | 'yellow' | 'orange' | 'red'
export type PipelineStatus = 'idle' | 'running' | 'complete' | 'error'
export type EvidenceSourceType =
  | 'lab'
  | 'literature'
  | 'guideline'
  | 'vitals'
  | 'history'
  | 'imaging'
export type EvidenceQuality = 'high' | 'medium' | 'low'
export type DrugWarningSeverity = 'critical' | 'moderate' | 'mild'
export type DoctorDecision = 'pending' | 'accepted' | 'rejected' | 'modified'

export type OverrideReasonCode =
  | 'missing_history'
  | 'lab_disagreement'
  | 'local_prevalence'
  | 'imaging_conflict'
  | 'clinical_mismatch'
  | 'other'

export interface ConsensusComputation {
  agentScores: Record<string, number>
  agentWeights: Record<string, number>
  weightedSum: number
  conflictPenalty: number
}

export interface EvidenceItem {
  id: string
  source: string
  sourceType: EvidenceSourceType
  qualityLevel: EvidenceQuality
  excerpt: string
  url?: string
  publishedYear?: number
}

export interface DrugWarning {
  id: string
  severity: DrugWarningSeverity
  drug1: string
  drug2: string
  description: string
  recommendation: string
}

export interface DiagnosisCandidate {
  id: string
  rank: number
  diagnosisName: string
  icdCode: string
  confidence: number
  supportingEvidence: EvidenceItem[]
  contradictingFactors: string[]
  drugWarnings: DrugWarning[]
  recommendedTests: string[]
  doctorDecision: DoctorDecision
  doctorNote?: string
  modifiedDiagnosis?: string
  overrideReasonCode?: OverrideReasonCode
  overrideReasonNote?: string
  agentAgreementScore: number
  consensusComputation?: ConsensusComputation
}

export interface RiskScores {
  deterioration24h: number
  readmission30d: number
  icuEscalation: number
}

export interface Vitals {
  id: string
  patientId: string
  caseId?: string
  recordedAt: string
  bpSystolic: number
  bpDiastolic: number
  heartRate: number
  respiratoryRate: number
  temperatureCelsius: number
  spo2: number
  weightKg: number
  heightCm: number
  bmi: number
  recordedBy: string
}

export interface LabResult {
  id: string
  name: string
  value: number
  unit: string
  referenceMin: number
  referenceMax: number
  status: 'normal' | 'low' | 'high' | 'critical'
  recordedAt: string
}

export interface ClinicalNote {
  id: string
  caseId: string
  authorId: string
  authorName: string
  content: string
  language: string
  createdAt: string
  updatedAt: string
}

export interface DebateTranscriptEntry {
  speaker: string
  role: 'claim' | 'rebuttal' | 'resolution'
  text: string
  at: string
}

export interface CaseConflict {
  id: string
  agent1Id: string
  agent2Id: string
  conflictType: string
  agent1Claim: string
  agent2Claim: string
  resolution: string
  resolvedByOrchestrator: boolean
  agent1Rebuttal?: string
  agent2Rebuttal?: string
  debateTranscript?: DebateTranscriptEntry[]
}

export interface UploadedDocument {
  id: string
  fileName: string
  fileType: 'pdf' | 'image' | 'dicom'
  url: string
  ocrText?: string
  ocrStatus?: 'pending' | 'complete' | 'failed' | 'skipped'
  uploadedAt: string
  uploadedBy: string
}

export interface Case {
  id: string
  patientId: string
  patientName?: string
  status: CaseStatus
  triageLevel: TriageLevel
  chiefComplaint: string
  clinicalNotes: string
  language: string
  department: string
  assignedDoctorId: string
  assignedDoctorName: string
  pipelineStatus: PipelineStatus
  differential: DiagnosisCandidate[]
  agentOutputs: AgentOutput[]
  interAgentAgreementScore: number
  conflicts: CaseConflict[]
  riskScores: RiskScores
  vitals: Vitals[]
  labResults: LabResult[]
  uploadedDocuments: UploadedDocument[]
  notes: ClinicalNote[]
  collaborators: string[]
  createdAt: string
  updatedAt: string
  closedAt?: string
  finalDiagnosis?: string
  outcome?: string
}

export interface CaseListItem {
  id: string
  patientId: string
  patientName: string
  patientAge: number
  patientGender: 'male' | 'female' | 'other'
  status: CaseStatus
  triageLevel: TriageLevel
  chiefComplaint: string
  topDiagnosis?: string
  topDiagnosisConfidence?: number
  assignedDoctorName: string
  department: string
  pipelineStatus: PipelineStatus
  createdAt: string
  updatedAt: string
}
