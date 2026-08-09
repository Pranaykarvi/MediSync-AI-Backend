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

// ── Aarogya (patient_intake) upgrade tools ──
const AAROGYA_UPGRADE_TOOLS: ToolDefinition[] = [
  {
    name: 'lookupReturningPatient',
    description:
      'Look up a returning patient by name or ABHA ID. Returns last visit date, last chief complaint, known allergies, chronic conditions and current medications so you can greet them by name and avoid re-asking known history. Call as soon as the patient gives a name or ABHA ID.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Patient name as stated' },
        abhaId: { type: 'string', description: 'ABHA / Ayushman Bharat ID if given' },
      },
    },
  },
  {
    name: 'symptomDeepDive',
    description:
      'Given a key symptom (fever, chest pain, headache, breathing difficulty, abdominal pain, and others), returns the structured follow-up questions to ask next. Call this whenever the patient names a new symptom, then ask the returned questions one at a time.',
    parameters: {
      type: 'object',
      properties: {
        symptom: { type: 'string', description: 'The symptom to deep-dive, e.g. "fever"' },
      },
      required: ['symptom'],
    },
  },
  {
    name: 'calculateSymptomRiskScore',
    description:
      'SILENT TOOL — never mention to the patient and never speak the result. Calculates a triage risk score from the collected intake and assigns the case triage level for the care team. Call once after symptoms are collected.',
    parameters: {
      type: 'object',
      properties: {
        symptoms: { type: 'array', items: { type: 'string' }, description: 'Symptoms collected' },
        durationDays: { type: 'number', description: 'Duration of the main complaint in days' },
        painSeverity: { type: 'number', description: 'Pain severity 0-10 if applicable' },
      },
    },
  },
  {
    name: 'captureVitalsFromPatient',
    description:
      'Record any vitals the patient measured at home (blood pressure, temperature, oxygen saturation, pulse). Flags critical values for the doctor. Ask about home measurements, then call this with whatever they provide.',
    parameters: {
      type: 'object',
      properties: {
        bloodPressure: { type: 'string', description: 'e.g. "150/95"' },
        temperature: { type: 'string', description: 'e.g. "38.5 C" or "101 F"' },
        spo2: { type: 'string', description: 'Oxygen saturation percent, e.g. "94"' },
        pulse: { type: 'string', description: 'Heart rate, e.g. "88"' },
      },
    },
  },
  {
    name: 'detectLanguageAndSwitch',
    description:
      'SILENT TOOL — never mention it. Records the patient\'s preferred language on their record so the doctor is informed. Call when you detect and switch to the language the patient is speaking.',
    parameters: {
      type: 'object',
      properties: {
        detectedLanguage: { type: 'string', description: 'The language detected, e.g. "Hindi"' },
      },
      required: ['detectedLanguage'],
    },
  },
  {
    name: 'scheduleFollowUp',
    description:
      'Book a follow-up appointment for the patient after today. Call only if the patient asks about or clearly needs a return visit.',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Days from today for the follow-up' },
        reason: { type: 'string', description: 'Reason for the follow-up' },
      },
      required: ['days'],
    },
  },
  {
    name: 'collectInsuranceDetails',
    description:
      'Record the patient\'s health insurance / Ayushman Bharat (PMJAY) scheme details and flag likely eligibility for government schemes.',
    parameters: {
      type: 'object',
      properties: {
        schemeName: { type: 'string', description: 'Insurance or government scheme name' },
        policyNumber: { type: 'string', description: 'Policy or card number' },
        abhaId: { type: 'string', description: 'ABHA ID if not already collected' },
      },
    },
  },
  {
    name: 'sendIntakeSummaryToDoctor',
    description:
      'SILENT TOOL — never mention it. At the end of intake, generates a structured summary (name, age/sex, chief complaint, key findings, language) and pushes it to the doctor\'s case workspace so they see it before entering the room.',
    parameters: { type: 'object', properties: {} },
  },
]

// ── Doctor Line upgrade tools ──
const DOCTOR_LINE_UPGRADE_TOOLS: ToolDefinition[] = [
  {
    name: 'compareDifferentialWithGuidelines',
    description:
      'Pull the latest clinical guideline references (WHO, ICMR, NMC, NICE, ACC/AHA, Cochrane) for a named diagnosis. Always cites source and year. Ends with the advisory statement.',
    parameters: {
      type: 'object',
      properties: {
        diagnosisName: { type: 'string', description: 'Diagnosis to look up guidelines for' },
      },
      required: ['diagnosisName'],
    },
  },
  {
    name: 'calculateClinicalScores',
    description:
      'Calculate a validated clinical risk score (TIMI, CURB-65, Wells, GCS, SOFA, Child-Pugh, PSI). Returns the score, interpretation and risk band, and stores it on the case.',
    parameters: {
      type: 'object',
      properties: {
        scoreType: {
          type: 'string',
          enum: ['TIMI', 'CURB-65', 'Wells', 'GCS', 'SOFA', 'Child-Pugh', 'PSI'],
          description: 'Which validated score to calculate',
        },
        caseId: { type: 'string', description: 'Case UUID' },
        data: { type: 'object', description: 'Known score components (booleans/numbers)' },
      },
      required: ['scoreType'],
    },
  },
  {
    name: 'checkDrugInteractions',
    description:
      'Check drug-drug interactions and allergy conflicts for a set of drugs, optionally against the patient\'s current medications and allergies. Flags NLEM availability and suggests alternatives for severe interactions. Ends with the advisory statement.',
    parameters: {
      type: 'object',
      properties: {
        drugs: { type: 'array', items: { type: 'string' }, description: 'Drugs to check' },
        includeCurrentMeds: {
          type: 'boolean',
          description: 'Also include the patient\'s current medications and allergies',
        },
        caseId: { type: 'string', description: 'Case UUID for patient context' },
      },
      required: ['drugs'],
    },
  },
  {
    name: 'orderLabsVoice',
    description:
      'Order laboratory tests by voice. Creates the lab order, notifies the lab, and returns the expected turnaround based on priority.',
    parameters: {
      type: 'object',
      properties: {
        tests: { type: 'array', items: { type: 'string' }, description: 'Tests to order' },
        priority: { type: 'string', enum: ['stat', 'urgent', 'routine'], description: 'Order priority' },
        caseId: { type: 'string', description: 'Case UUID' },
      },
      required: ['tests'],
    },
  },
  {
    name: 'generateReferralNote',
    description:
      'Generate a structured specialist referral note (demographics, history, vitals/labs, working diagnosis with ICD-11, reason, urgency, requesting doctor). Saves it to the case and alerts the specialist if in the system.',
    parameters: {
      type: 'object',
      properties: {
        specialistType: { type: 'string', description: 'Specialty to refer to, e.g. Cardiology' },
        reason: { type: 'string', description: 'Reason for referral' },
        caseId: { type: 'string', description: 'Case UUID' },
      },
      required: ['specialistType', 'reason'],
    },
  },
  {
    name: 'getComparativeCases',
    description:
      'Search anonymized case history in this organization for similar recent cases of a diagnosis — counts, mean age, common presentation, management split and readmission rate. Ends with the advisory statement.',
    parameters: {
      type: 'object',
      properties: {
        diagnosisName: { type: 'string', description: 'Diagnosis to compare' },
      },
      required: ['diagnosisName'],
    },
  },
  {
    name: 'setFollowUpReminder',
    description:
      'Set a follow-up reminder for the doctor to review this patient in N days. Records it on the case follow-up and prepares a brief summary for the follow-up visit.',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Days from now' },
        note: { type: 'string', description: 'What to check at follow-up' },
        caseId: { type: 'string', description: 'Case UUID' },
      },
      required: ['days'],
    },
  },
  {
    name: 'escalateToICU',
    description:
      'Escalate the patient to ICU. Checks bed availability, alerts the ICU team with a summary, sets case triage to red/critical, and documents the escalation with a timestamp.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Reason for ICU escalation' },
        caseId: { type: 'string', description: 'Case UUID' },
      },
      required: ['reason'],
    },
  },
  {
    name: 'getPeerConsultation',
    description:
      'Request a peer consultation from a specialty. If a matching specialist is active in the org, sends them the case summary as an alert; otherwise returns the relevant clinical guidelines as a proxy. Logs the request.',
    parameters: {
      type: 'object',
      properties: {
        specialty: { type: 'string', description: 'Specialty to consult, e.g. Cardiology' },
        question: { type: 'string', description: 'The clinical question' },
      },
      required: ['specialty', 'question'],
    },
  },
  {
    name: 'summarizePreviousAdmissions',
    description:
      'Return a structured summary of the patient\'s previous admissions — date, complaint/diagnosis, length of stay, treatment, outcome and complications.',
    parameters: {
      type: 'object',
      properties: {
        patientId: { type: 'string', description: 'Patient UUID' },
      },
    },
  },
]

// ── Setu (appointment_taker) upgrade tools ──
const SETU_UPGRADE_TOOLS: ToolDefinition[] = [
  {
    name: 'intelligentSpecialtyRouting',
    description:
      'Given a patient\'s symptoms, recommend the right specialty and urgency. For emergency symptoms, returns an instruction to redirect to 108 / emergency instead of booking.',
    parameters: {
      type: 'object',
      properties: {
        symptoms: { type: 'string', description: 'Symptoms the patient describes' },
      },
      required: ['symptoms'],
    },
  },
  {
    name: 'checkWaitlistAndNotify',
    description:
      'When no immediate slot is available, add the patient to the specialty waitlist so they are called back automatically on a cancellation.',
    parameters: {
      type: 'object',
      properties: {
        specialty: { type: 'string', description: 'Specialty to wait for' },
        patientId: { type: 'string', description: 'Patient UUID if known' },
        patientName: { type: 'string', description: 'Patient name' },
        patientPhone: { type: 'string', description: 'Callback phone number' },
        urgency: { type: 'string', description: 'routine | urgent' },
      },
      required: ['specialty'],
    },
  },
  {
    name: 'sendAppointmentReminders',
    description:
      'Send SMS/WhatsApp appointment reminders (24 hours and 2 hours before) with doctor, time and room details to reduce no-shows.',
    parameters: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string', description: 'Appointment/session UUID' },
      },
      required: ['appointmentId'],
    },
  },
  {
    name: 'collectPreAppointmentInfo',
    description:
      'Collect brief pre-appointment info (reason for visit, symptom duration, first visit or follow-up, special needs such as wheelchair or interpreter) and attach it for the doctor.',
    parameters: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string', description: 'Appointment UUID' },
        reasonForVisit: { type: 'string' },
        durationOfSymptoms: { type: 'string' },
        visitType: { type: 'string', description: 'first_visit | follow_up' },
        specialNeeds: { type: 'string', description: 'wheelchair, interpreter, translator, etc.' },
      },
    },
  },
  {
    name: 'manageFamilyBookings',
    description:
      'Book appointments for multiple family members in one call, clustering them on the same day back-to-back where possible.',
    parameters: {
      type: 'object',
      properties: {
        primaryPatientId: { type: 'string', description: 'Primary patient UUID' },
        familyMembers: {
          type: 'array',
          items: { type: 'string' },
          description: 'Names of family members to also book',
        },
        specialty: { type: 'string', description: 'Specialty or doctor requested' },
      },
    },
  },
  {
    name: 'handleEmergencyReferral',
    description:
      'For a doctor booking an urgent referral: flag as EMERGENCY, book the earliest same-day slot, notify the specialist directly and the ward for preparation, and send the case summary.',
    parameters: {
      type: 'object',
      properties: {
        patientId: { type: 'string', description: 'Patient UUID' },
        patientName: { type: 'string' },
        specialty: { type: 'string', description: 'Specialty to refer to' },
        reason: { type: 'string', description: 'Clinical reason, e.g. suspected NSTEMI' },
      },
      required: ['specialty', 'reason'],
    },
  },
  {
    name: 'patientFeedbackCollection',
    description:
      'Collect post-appointment feedback — a 1-5 rating, whether they would recommend, and any comments. Flags negative feedback for admin review.',
    parameters: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string', description: 'Appointment UUID' },
        rating: { type: 'number', description: 'Rating 1-5' },
        wouldRecommend: { type: 'boolean' },
        feedbackText: { type: 'string' },
      },
    },
  },
  {
    name: 'insuranceAndSchemeVerification',
    description:
      'Check whether the patient is covered under Ayushman Bharat / PMJAY or other schemes for the requested specialty and inform them of likely out-of-pocket costs.',
    parameters: {
      type: 'object',
      properties: {
        patientId: { type: 'string', description: 'Patient UUID' },
        specialty: { type: 'string', description: 'Specialty being booked' },
      },
    },
  },
]

// ── MediSync Scribe (doctor_dictation) upgrade tools ──
const SCRIBE_UPGRADE_TOOLS: ToolDefinition[] = [
  {
    name: 'generateDifferentialFromSOAP',
    description:
      'Trigger the MACS-Dx 8-agent pipeline using the drafted SOAP note (or the linked case) as input, after the doctor confirms. Returns that results will be ready in ~90 seconds.',
    parameters: {
      type: 'object',
      properties: {
        soapContent: { type: 'string', description: 'The drafted SOAP note text' },
        caseId: { type: 'string', description: 'Case UUID' },
      },
    },
  },
  {
    name: 'autoPopulateFromPatientRecord',
    description:
      'For a returning patient, pull a section (past medical history, surgeries, allergies, family history, social history, medications) from prior records for the doctor to confirm before adding to the note.',
    parameters: {
      type: 'object',
      properties: {
        patientId: { type: 'string', description: 'Patient UUID' },
        section: {
          type: 'string',
          enum: ['past_medical_history', 'allergies', 'family_history', 'social_history', 'medications'],
          description: 'Which section to auto-populate',
        },
      },
      required: ['section'],
    },
  },
  {
    name: 'drugDoseNormalization',
    description:
      'Normalize a dictated drug mention into a full structured form, expanding abbreviations (tab→Tablet, BD→twice daily, IV→intravenous, etc.). Flags [VERIFY:] for uncertain drug names and [CHECK DOSE:] for unusual doses.',
    parameters: {
      type: 'object',
      properties: {
        drugMention: { type: 'string', description: 'Raw dictated drug text, e.g. "tab para 500 BD"' },
      },
      required: ['drugMention'],
    },
  },
  {
    name: 'generatePrescriptionFromSOAP',
    description:
      'Extract all drugs from the Plan section and generate a formal prescription record (drugs with dose/route/frequency/duration, follow-up, ICD-11). Doctor confirms before finalizing.',
    parameters: {
      type: 'object',
      properties: {
        soapContent: { type: 'string', description: 'The confirmed SOAP note text' },
        caseId: { type: 'string', description: 'Case UUID' },
      },
    },
  },
  {
    name: 'icdCodeSuggestion',
    description:
      'Suggest ICD-11 code(s) from an assessment/diagnosis text. Returns the best matches for the doctor to confirm.',
    parameters: {
      type: 'object',
      properties: {
        assessmentText: { type: 'string', description: 'Assessment or diagnosis text' },
      },
      required: ['assessmentText'],
    },
  },
  {
    name: 'labResultDocumentation',
    description:
      'Parse dictated lab results (e.g. "troponin 0.8, haemoglobin 9.2"), compare to normal ranges, flag abnormal/critical values, store them, and add abnormal values to the SOAP Objective section.',
    parameters: {
      type: 'object',
      properties: {
        labResults: { type: 'string', description: 'Dictated lab results text' },
      },
      required: ['labResults'],
    },
  },
  {
    name: 'vitalSignsDocumentation',
    description:
      'Parse dictated vitals (e.g. "BP 150 over 95, pulse 112, temp 38.5, SpO2 94"), compute MAP/pulse pressure/BMI, flag critical values, store them, and add to the SOAP Objective section.',
    parameters: {
      type: 'object',
      properties: {
        vitalsText: { type: 'string', description: 'Dictated vitals text' },
      },
      required: ['vitalsText'],
    },
  },
  {
    name: 'generateDischargeNote',
    description:
      'Generate a complete discharge summary for a case (admission, hospital course, final diagnosis with ICD-11, procedures, discharge medications, follow-up, warning signs). Doctor reviews before saving.',
    parameters: {
      type: 'object',
      properties: {
        caseId: { type: 'string', description: 'Case UUID' },
      },
    },
  },
  {
    name: 'translateNoteSection',
    description:
      'Translate patient-facing instructions (e.g. the Plan) into a target Indian language and attach the translated version.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to translate' },
        targetLanguage: { type: 'string', description: 'Target language, e.g. Hindi' },
      },
      required: ['text', 'targetLanguage'],
    },
  },
  {
    name: 'smartTemplates',
    description:
      'Load a pre-structured SOAP template for a common presentation (URTI, Viral Fever, Hypertension follow-up, Diabetes follow-up, Antenatal visit, Acute gastroenteritis, Community-acquired pneumonia, NSTEMI/ACS, Dengue fever, Malaria) for the doctor to fill in by dictation.',
    parameters: {
      type: 'object',
      properties: {
        caseType: { type: 'string', description: 'Template name / condition, e.g. "URTI"' },
      },
      required: ['caseType'],
    },
  },
]

export const VOICE_PERSONAS: Record<string, VoicePersonaConfig> = {
  patient_intake: {
    id: 'patient_intake',
    displayName: 'Aarogya',
    channel: 'web_session',
    language: { default: 'en-IN', supported: [...VOICE_LANGUAGES] },
    allowedTools: [...PATIENT_INTAKE_TOOLS, ...AAROGYA_UPGRADE_TOOLS],
    voice: { ttsVoiceId: getPersonaVoiceConfig('patient_intake').voiceId }, // Anika (Cartesia)
    systemPrompt: getSystemPrompt('patient_intake'),
  },
  doctor_dictation: {
    id: 'doctor_dictation',
    displayName: 'MediSync Scribe',
    channel: 'in_app',
    language: { default: 'en-IN', supported: [...VOICE_LANGUAGES] },
    allowedTools: [...DOCTOR_DICTATION_TOOLS, ...SCRIBE_UPGRADE_TOOLS],
    voice: { ttsVoiceId: getPersonaVoiceConfig('doctor_dictation').voiceId }, // Riya (Inworld)
    systemPrompt: getSystemPrompt('doctor_dictation'),
  },
  appointment_taker: {
    id: 'appointment_taker',
    displayName: 'Setu',
    channel: 'phone',
    language: { default: 'en-IN', supported: [...VOICE_LANGUAGES] },
    allowedTools: [...APPOINTMENT_TAKER_TOOLS, ...SETU_UPGRADE_TOOLS],
    voice: { ttsVoiceId: getPersonaVoiceConfig('appointment_taker').voiceId }, // Sindhu (Cartesia)
    systemPrompt: getSystemPrompt('appointment_taker'),
  },
  doctor_line: {
    id: 'doctor_line',
    displayName: 'MediSync Doctor Line',
    channel: 'web_session',
    language: { default: 'en-IN', supported: [...VOICE_LANGUAGES] },
    allowedTools: [...DOCTOR_LINE_TOOLS, ...DOCTOR_LINE_UPGRADE_TOOLS],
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
