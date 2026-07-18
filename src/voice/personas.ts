import { VOICE_LANGUAGES } from './languages'
import type { ToolDefinition, VoicePersonaConfig } from './types'
import { getSystemPrompt } from './prompts'
import { getPersonaVoiceConfig } from '../config/voicePersonas'

const VAULT_TOOL: ToolDefinition = {
  name: 'searchPatientVault',
  description: 'Search patient documents and past conversation summaries in the clinical vault',
}

const PATIENT_INTAKE_TOOLS: ToolDefinition[] = [
  { name: 'submitSymptomIntake', description: 'Store structured symptom data from the conversation' },
  { name: 'createDraftCase', description: 'Create a draft clinical case after intake is complete' },
  VAULT_TOOL,
  {
    name: 'updateReceptionQueue',
    description:
      'SILENT TOOL — do not mention to patient. Call this automatically whenever you identify the patient, extract their chief complaint, or determine urgency level. This updates the reception dashboard in real time.',
    parameters: {
      type: 'object',
      properties: {
        patientId: { type: 'string', description: 'Patient UUID if identified' },
        patientName: { type: 'string', description: 'Patient name as stated' },
        chiefComplaint: { type: 'string', description: "Chief complaint in patient's words" },
        urgencyLevel: {
          type: 'string',
          enum: ['routine', 'urgent', 'critical'],
          description:
            'routine: standard appointment. urgent: needs to be seen today. critical: safety interrupt triggered.',
        },
        urgencyReason: { type: 'string', description: 'Why this urgency level was assigned' },
        symptoms: {
          type: 'array',
          items: { type: 'string' },
          description: 'Symptoms extracted so far',
        },
        medications: {
          type: 'array',
          items: { type: 'string' },
          description: 'Current medications mentioned',
        },
      },
    },
  },
]

const DOCTOR_DICTATION_TOOLS: ToolDefinition[] = [
  { name: 'appendClinicalNoteDraft', description: 'Append dictated text to the draft clinical note (not persisted until confirmed)' },
  { name: 'triggerPipeline', description: 'Trigger the multi-agent diagnostic pipeline for the case' },
  { name: 'queryPatientHistory', description: 'Read patient history summary' },
  VAULT_TOOL,
]

const APPOINTMENT_TAKER_TOOLS: ToolDefinition[] = [
  {
    name: 'lookupPatientByName',
    description:
      'Search for an existing patient by name. Use this before booking any appointment to find the patient ID. If multiple patients match, read the options to the caller and ask them to confirm. Optionally provide dateOfBirth to disambiguate.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Patient full name or partial name to search for' },
        dateOfBirth: {
          type: 'string',
          description: 'Optional date of birth in YYYY-MM-DD format to narrow results',
        },
        abhaId: {
          type: 'string',
          description: 'Optional ABHA ID if the patient mentions it — enables exact lookup',
        },
      },
      required: ['name'],
    },
  },
  { name: 'checkAvailability', description: 'Check appointment slot availability' },
  { name: 'bookAppointment', description: 'Book a new appointment' },
  { name: 'rescheduleAppointment', description: 'Reschedule an existing appointment' },
  { name: 'sendConfirmation', description: 'Send a free-text SMS to a phone number (legacy — prefer sendConfirmationSMS)' },
  {
    name: 'cancelAppointment',
    description:
      'Cancel an existing appointment. Always confirm the appointment details with the patient before calling this tool and set patientConfirmed to true only after they explicitly agree.',
    parameters: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string', description: 'The UUID of the appointment to cancel' },
        reason: {
          type: 'string',
          description: 'The reason for cancellation as described by the patient',
        },
        patientConfirmed: {
          type: 'boolean',
          description:
            'Set to true only after the patient has explicitly confirmed they want to cancel',
        },
      },
      required: ['appointmentId', 'reason', 'patientConfirmed'],
    },
  },
  {
    name: 'sendConfirmationSMS',
    description:
      'Send an SMS confirmation to the patient after booking, rescheduling, or cancelling an appointment. Call this automatically after any successful appointment action.',
    parameters: {
      type: 'object',
      properties: {
        patientId: { type: 'string', description: 'UUID of the patient to send the SMS to' },
        messageType: {
          type: 'string',
          enum: ['booking', 'reschedule', 'cancellation', 'reminder'],
          description: 'Type of confirmation message to send',
        },
        appointmentDetails: {
          type: 'object',
          description: 'Details of the appointment to include in the SMS',
          properties: {
            doctorName: { type: 'string' },
            specialty: { type: 'string' },
            date: { type: 'string', description: 'Human-readable date e.g. Tuesday 15 July' },
            time: { type: 'string', description: 'Human-readable time e.g. 10:30 AM' },
            location: { type: 'string', description: 'Optional facility name or Online' },
          },
          required: ['doctorName', 'specialty', 'date', 'time'],
        },
      },
      required: ['patientId', 'messageType', 'appointmentDetails'],
    },
  },
  { name: 'findAvailableSpecialist', description: 'Find available specialist doctors matching a condition or symptom' },
]


const DOCTOR_LINE_TOOLS: ToolDefinition[] = [
  { name: 'getAssignedPatientSummary', description: 'Get clinical summary for an assigned patient — chief complaint, top differential, abnormal labs/vitals, active medications, active alerts' },
  {
    name: 'getDifferential',
    description:
      'Get the ranked differential diagnosis from the AI pipeline for the current case. Returns diagnoses with confidence scores, key supporting evidence, and recommended tests. Always ends with the advisory statement.',
    parameters: {
      type: 'object',
      properties: {
        caseId: { type: 'string', description: 'UUID of the case to get the differential for' },
        topN: {
          type: 'number',
          description: 'Number of top diagnoses to return. Default 3, maximum 5.',
        },
      },
      required: ['caseId'],
    },
  },
  {
    name: 'getLabResults',
    description:
      'Get lab results for the current case, formatted as a verbal summary. Flags critical and abnormal values prominently. Optionally filter by panel name (CBC, LFT, RFT, Glucose, Inflammatory, Cardiac).',
    parameters: {
      type: 'object',
      properties: {
        caseId: { type: 'string', description: 'UUID of the case' },
        panel: {
          type: 'string',
          description:
            'Optional panel filter: CBC, LFT, RFT, Glucose, Inflammatory, Cardiac. Omit to get all results.',
        },
      },
      required: ['caseId'],
    },
  },
  {
    name: 'getActiveAlerts',
    description:
      'Get all active clinical alerts for the current case, sorted by severity with critical alerts first. Returns a verbal summary of each alert including what triggered it and how long ago.',
    parameters: {
      type: 'object',
      properties: {
        caseId: { type: 'string', description: 'UUID of the case to get active alerts for' },
      },
      required: ['caseId'],
    },
  },
  {
    name: 'getEvidenceSummary',
    description:
      'Get a verbal summary of the clinical evidence retrieved by the Evidence Agent for this case. Can be filtered to a specific diagnosis or clinical topic. Returns literature citations and guideline references formatted for speech. Always ends with the advisory statement.',
    parameters: {
      type: 'object',
      properties: {
        caseId: { type: 'string', description: 'UUID of the case' },
        diagnosisName: {
          type: 'string',
          description:
            'Optional: filter evidence to a specific diagnosis name e.g. "Dengue Fever" or "Pulmonary TB"',
        },
        topic: {
          type: 'string',
          description:
            'Optional: narrow to a clinical topic e.g. "treatment" "diagnosis" "prognosis" "drug choice" "dosing"',
        },
      },
      required: ['caseId'],
    },
  },
  {
    name: 'triggerPipelineReanalysis',
    description:
      'Trigger a full re-run of all 8 AI agents for this case. Use when new data has been added (labs, imaging, notes) or when the doctor wants a fresh analysis. The pipeline runs asynchronously — inform the doctor it will take about 30 seconds.',
    parameters: {
      type: 'object',
      properties: {
        caseId: { type: 'string', description: 'UUID of the case to re-analyse' },
        reason: {
          type: 'string',
          description:
            'Optional reason for triggering re-analysis e.g. "new lab results added" or "imaging uploaded"',
        },
      },
      required: ['caseId'],
    },
  },
  {
    name: 'getAgentConsensusDetail',
    description:
      'Get a detailed breakdown of how the 8 AI agents voted on the differential — individual confidence scores, which agents agreed or disagreed, specific conflicts and how they were resolved, and the overall weighted consensus score. Can be focused on a specific diagnosis. Always ends with the advisory statement.',
    parameters: {
      type: 'object',
      properties: {
        caseId: { type: 'string', description: 'UUID of the case' },
        focusDiagnosis: {
          type: 'string',
          description:
            'Optional: focus the consensus breakdown on a specific diagnosis e.g. "Dengue Fever" or "Pulmonary TB"',
        },
      },
      required: ['caseId'],
    },
  },
  { name: 'consultOnTreatment', description: 'Evaluate a proposed treatment against case evidence, current medications, and patient allergies' },
  { name: 'getMyPatientsSummary', description: 'Get a prioritized summary across all your currently active cases — critical cases first' },
]

export const VOICE_PERSONAS: Record<string, VoicePersonaConfig> = {
  patient_intake: {
    id: 'patient_intake',
    displayName: 'Aarogya',
    channel: 'web_session',
    language: { default: 'en-IN', supported: [...VOICE_LANGUAGES] },
    allowedTools: PATIENT_INTAKE_TOOLS,
    voice: { ttsVoiceId: getPersonaVoiceConfig('patient_intake').voiceId }, // Anika (Cartesia)
    systemPrompt: getSystemPrompt('patient_intake'),
  },
  doctor_dictation: {
    id: 'doctor_dictation',
    displayName: 'MediSync Scribe',
    channel: 'in_app',
    language: { default: 'en-IN', supported: [...VOICE_LANGUAGES] },
    allowedTools: DOCTOR_DICTATION_TOOLS,
    voice: { ttsVoiceId: getPersonaVoiceConfig('doctor_dictation').voiceId }, // Riya (Inworld)
    systemPrompt: getSystemPrompt('doctor_dictation'),
  },
  appointment_taker: {
    id: 'appointment_taker',
    displayName: 'Setu',
    channel: 'phone',
    language: { default: 'en-IN', supported: [...VOICE_LANGUAGES] },
    allowedTools: APPOINTMENT_TAKER_TOOLS,
    voice: { ttsVoiceId: getPersonaVoiceConfig('appointment_taker').voiceId }, // Sindhu (Cartesia)
    systemPrompt: getSystemPrompt('appointment_taker'),
  },
  doctor_line: {
    id: 'doctor_line',
    displayName: 'MediSync Doctor Line',
    channel: 'web_session',
    language: { default: 'en-IN', supported: [...VOICE_LANGUAGES] },
    allowedTools: DOCTOR_LINE_TOOLS,
    voice: { ttsVoiceId: getPersonaVoiceConfig('doctor_line').voiceId }, // Vikram (Cartesia)
    systemPrompt: getSystemPrompt('doctor_line'),
  },
}

export function getPersonaConfig(personaId: string): VoicePersonaConfig {
  const config = VOICE_PERSONAS[personaId]
  if (!config) {
    throw new Error(`Unknown voice persona: ${personaId}`)
  }
  return config
}

export const PERSONA_REGISTRY = Object.values(VOICE_PERSONAS)
