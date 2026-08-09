export type VoicePersonaId = 'patient_intake' | 'doctor_dictation' | 'appointment_taker' | 'doctor_line'
export type VoiceChannel = 'web_session' | 'in_app' | 'phone'
export type VoiceSessionStatus = 'in_progress' | 'completed' | 'escalated' | 'abandoned'

export type VoiceToolName =
  | 'submitSymptomIntake'
  | 'createDraftCase'
  | 'appendClinicalNoteDraft'
  | 'triggerPipeline'
  | 'queryPatientHistory'
  | 'checkAvailability'
  | 'bookAppointment'
  | 'rescheduleAppointment'
  | 'sendConfirmation'
  | 'searchPatientVault'
  | 'getAssignedPatientSummary'
  | 'consultOnTreatment'
  | 'getMyPatientsSummary'
  | 'findAvailableSpecialist'
  | 'cancelAppointment'
  | 'sendConfirmationSMS'
  | 'getDifferential'
  | 'getLabResults'
  | 'getActiveAlerts'
  | 'lookupPatientByName'
  | 'getEvidenceSummary'
  | 'triggerPipelineReanalysis'
  | 'getAgentConsensusDetail'
  | 'updateReceptionQueue'
  // ── Aarogya (patient_intake) upgrade ──
  | 'lookupReturningPatient'
  | 'symptomDeepDive'
  | 'calculateSymptomRiskScore'
  | 'captureVitalsFromPatient'
  | 'detectLanguageAndSwitch'
  | 'scheduleFollowUp'
  | 'collectInsuranceDetails'
  | 'sendIntakeSummaryToDoctor'
  // ── Doctor Line upgrade ──
  | 'compareDifferentialWithGuidelines'
  | 'calculateClinicalScores'
  | 'checkDrugInteractions'
  | 'orderLabsVoice'
  | 'generateReferralNote'
  | 'getComparativeCases'
  | 'setFollowUpReminder'
  | 'escalateToICU'
  | 'getPeerConsultation'
  | 'summarizePreviousAdmissions'
  // ── Setu (appointment_taker) upgrade ──
  | 'intelligentSpecialtyRouting'
  | 'checkWaitlistAndNotify'
  | 'sendAppointmentReminders'
  | 'collectPreAppointmentInfo'
  | 'manageFamilyBookings'
  | 'handleEmergencyReferral'
  | 'patientFeedbackCollection'
  | 'insuranceAndSchemeVerification'
  // ── MediSync Scribe (doctor_dictation) upgrade ──
  | 'generateDifferentialFromSOAP'
  | 'autoPopulateFromPatientRecord'
  | 'drugDoseNormalization'
  | 'generatePrescriptionFromSOAP'
  | 'icdCodeSuggestion'
  | 'labResultDocumentation'
  | 'vitalSignsDocumentation'
  | 'generateDischargeNote'
  | 'translateNoteSection'
  | 'smartTemplates'

export interface ToolDefinition {
  name: VoiceToolName
  description: string
  /** Optional JSON Schema for the tool's arguments (passed to Ultravox). */
  parameters?: Record<string, unknown>
}

export interface TranscriptEntry {
  speaker: 'user' | 'assistant' | 'system'
  text: string
  at: string
}

export interface TranscriptChunk {
  text: string
  speaker: 'user' | 'assistant'
  language?: string
}

export interface SafetyInterrupt {
  matchedPattern: string
  reason: string
  action: 'escalate_phone' | 'escalate_web_alert'
}

export interface SessionContext {
  sessionId: string
  organizationId?: string
  patientId?: string
  caseId?: string
  actorId?: string
  language: string
  channel: VoiceChannel
}

export interface VoicePersonaConfig {
  id: VoicePersonaId
  displayName: string
  systemPrompt: string
  allowedTools: ToolDefinition[]
  channel: VoiceChannel
  language: { default: string; supported: string[] }
  voice?: { ttsVoiceId?: string }
}

export interface AgentTurn {
  assistantText: string
  toolCalls: Array<{ tool: VoiceToolName; args: Record<string, unknown> }>
  escalated: boolean
  escalationReason?: string
  sessionStatus: VoiceSessionStatus
}

export interface VoiceSessionRecord {
  id: string
  accessToken?: string
  persona: VoicePersonaId
  channel: VoiceChannel
  organizationId?: string
  patientId?: string
  caseId?: string
  transcript: TranscriptEntry[]
  draftNotes?: string
  structuredIntake?: Record<string, unknown>
  metadata: Record<string, unknown>
  status: VoiceSessionStatus
  escalationReason?: string
  startedAt: string
  endedAt?: string
}

export interface AudioChunk {
  mimeType: string
  data: Buffer | string
}
