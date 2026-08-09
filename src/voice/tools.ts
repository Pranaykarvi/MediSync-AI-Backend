import { logger } from '../lib/logger'
import type { VoicePersonaId, VoiceToolName } from './types'

/** Least-privilege tool map — enforced at runtime, not prompt-only. */
export const PERSONA_ALLOWED_TOOLS: Record<VoicePersonaId, VoiceToolName[]> = {
  patient_intake: [
    'submitSymptomIntake',
    'createDraftCase',
    'searchPatientVault',
    'updateReceptionQueue',
  ],
  doctor_dictation: [
    'appendClinicalNoteDraft',
    'triggerPipeline',
    'queryPatientHistory',
    'searchPatientVault',
  ],
  appointment_taker: [
    'lookupPatientByName',
    'checkAvailability',
    'bookAppointment',
    'rescheduleAppointment',
    'sendConfirmation',
    'sendConfirmationSMS',
    'cancelAppointment',
    'findAvailableSpecialist',
  ],
  doctor_line: [
    'getAssignedPatientSummary',
    'consultOnTreatment',
    'getMyPatientsSummary',
    'getDifferential',
    'getLabResults',
    'getActiveAlerts',
    'getEvidenceSummary',
    'triggerPipelineReanalysis',
    'getAgentConsensusDetail',
  ],
}

/** Clinical/case endpoints appointment_taker must never reach. */
export const CLINICAL_TOOL_NAMES: VoiceToolName[] = [
  'submitSymptomIntake',
  'createDraftCase',
  'appendClinicalNoteDraft',
  'triggerPipeline',
  'queryPatientHistory',
  'searchPatientVault',
  'getAssignedPatientSummary',
  'consultOnTreatment',
  'getMyPatientsSummary',
  'getDifferential',
  'getLabResults',
  'getActiveAlerts',
  'getEvidenceSummary',
  'triggerPipelineReanalysis',
  'getAgentConsensusDetail',
]

export function isToolAllowedForPersona(
  persona: VoicePersonaId,
  tool: VoiceToolName
): boolean {
  return PERSONA_ALLOWED_TOOLS[persona].includes(tool)
}

export function assertToolAccess(persona: VoicePersonaId, tool: VoiceToolName): void {
  if (!isToolAllowedForPersona(persona, tool)) {
    // Security-relevant: a persona attempted a tool outside its least-privilege
    // allow-list. Always log the attempt before rejecting.
    logger.warn('Voice tool access denied', {
      persona,
      tool,
      allowedTools: PERSONA_ALLOWED_TOOLS[persona],
    })
    throw new Error(`Tool ${tool} is not permitted for persona ${persona}`)
  }
}

export function appointmentTakerCannotReachClinicalTools(persona: VoicePersonaId): boolean {
  if (persona !== 'appointment_taker') return true
  return !CLINICAL_TOOL_NAMES.some((t) => PERSONA_ALLOWED_TOOLS.appointment_taker.includes(t))
}
