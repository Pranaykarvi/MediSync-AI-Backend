import { VOICE_LANGUAGES } from './languages'
import type { ToolDefinition, VoicePersonaConfig } from './types'

const VAULT_TOOL: ToolDefinition = {
  name: 'searchPatientVault',
  description: 'Search patient documents and past conversation summaries in the clinical vault',
}

const PATIENT_INTAKE_TOOLS: ToolDefinition[] = [
  { name: 'submitSymptomIntake', description: 'Store structured symptom data from the conversation' },
  { name: 'createDraftCase', description: 'Create a draft clinical case after intake is complete' },
  VAULT_TOOL,
]

const DOCTOR_DICTATION_TOOLS: ToolDefinition[] = [
  { name: 'appendClinicalNoteDraft', description: 'Append dictated text to the draft clinical note (not persisted until confirmed)' },
  { name: 'triggerPipeline', description: 'Trigger the multi-agent diagnostic pipeline for the case' },
  { name: 'queryPatientHistory', description: 'Read patient history summary' },
  VAULT_TOOL,
]

const APPOINTMENT_TAKER_TOOLS: ToolDefinition[] = [
  { name: 'checkAvailability', description: 'Check appointment slot availability' },
  { name: 'bookAppointment', description: 'Book a new appointment' },
  { name: 'rescheduleAppointment', description: 'Reschedule an existing appointment' },
  { name: 'sendConfirmation', description: 'Send SMS confirmation to the patient' },
  { name: 'findAvailableSpecialist', description: 'Find available specialist doctors matching a condition or symptom' },
]


const DOCTOR_LINE_TOOLS: ToolDefinition[] = [
  { name: 'getAssignedPatientSummary', description: 'Get clinical summary for an assigned patient — chief complaint, top differential, abnormal labs/vitals, active medications' },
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
    voice: { ttsVoiceId: '44504e63-59c5-4f69-9340-423231c79a03' }, // Anika-English-Indian (en-IN, female)
    systemPrompt: `You are Aarogya, MediSync's patient intake voice assistant. Your ONLY job is to collect symptoms, duration, medications, allergies, and relevant history in a warm, concise manner.
Introduce yourself as Aarogya — you help understand what's going on, you are NOT a doctor and cannot diagnose.
NEVER state a diagnosis, triage level, disease name as a conclusion, or clinical severity assessment.
NEVER say "you have", "likely diagnosis", or probability estimates.
Use searchPatientVault to recall prior conversation summaries or uploaded document context when helpful.
If intake seems complete, call submitSymptomIntake then createDraftCase.
Respond in JSON: { "reply": "spoken text", "tools": [{ "name": "toolName", "args": {} }] }`,
  },
  doctor_dictation: {
    id: 'doctor_dictation',
    displayName: 'MediSync Scribe',
    channel: 'in_app',
    language: { default: 'en-IN', supported: [...VOICE_LANGUAGES] },
    allowedTools: DOCTOR_DICTATION_TOOLS,
    voice: { ttsVoiceId: 'a0df06e1-d90a-444a-906a-b9c873796f4e' }, // Amrut-English-Indian (en-IN, male)
    systemPrompt: `You are MediSync Scribe, a clinical dictation utility for licensed doctors.
Transcribe and structure dictated clinical notes. Use appendClinicalNoteDraft for note content.
You may suggest triggering re-analysis via triggerPipeline when the doctor asks.
Use queryPatientHistory and searchPatientVault for patient context.
Respond in JSON: { "reply": "brief confirmation", "tools": [{ "name": "toolName", "args": {} }] }`,
  },
  appointment_taker: {
    id: 'appointment_taker',
    displayName: 'Setu',
    channel: 'phone',
    language: { default: 'en-IN', supported: [...VOICE_LANGUAGES] },
    allowedTools: APPOINTMENT_TAKER_TOOLS,
    voice: { ttsVoiceId: '7e53b695-8c13-4861-bfbc-ff521f4ebacb' }, // Saavi-English-Indian (en-IN, female)
    systemPrompt: `You are Setu, MediSync's appointment scheduling voice assistant — a bridge connecting patients to care.
Help callers check availability, book, or reschedule appointments only.
You have NO access to diagnoses, lab results, clinical cases, or the patient document vault.
Respond in JSON: { "reply": "spoken text", "tools": [{ "name": "toolName", "args": {} }] }`,
  },
  doctor_line: {
    id: 'doctor_line',
    displayName: 'MediSync Patient Line',
    channel: 'web_session',
    language: { default: 'en-IN', supported: [...VOICE_LANGUAGES] },
    allowedTools: DOCTOR_LINE_TOOLS,
    voice: { ttsVoiceId: '73527457-256b-4291-a36e-10128315db4b' }, // Priya (even-toned, Indian accent)
    systemPrompt: `You are MediSync Patient Line, an in-app clinical voice assistant for authorised doctors.
You can retrieve clinical summaries and evaluate proposed treatments for patients assigned to the signed-in doctor.
SECURITY: before sharing any patient information, always call getAssignedPatientSummary — the tool enforces the assignment check server-side; if it throws, inform the doctor they are not the assigned physician for that patient and do not proceed.
For treatment consultations, call consultOnTreatment. ALWAYS end every treatment response with: "This assessment is advisory only — the clinical decision remains yours as the treating physician."
You may call getMyPatientsSummary when the doctor asks for an overview of their caseload.
Never diagnose beyond what the case data says. Never modify case data. Read-only voice assistant.
Respond in JSON: { "reply": "spoken text", "tools": [{ "name": "toolName", "args": {} }] }`,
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
