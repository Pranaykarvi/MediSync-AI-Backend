import type { SessionContext, VoiceSessionRecord } from '../types'
import * as patientService from '../../services/patientService'
import { repository } from '../../db/repository'
import * as caseService from '../../services/caseService'
import * as healthRecordService from '../../services/healthRecordService'
import { parseVitals } from '../clinical/clinicalParsers'
import type { Patient } from '../../types/patient'
import type { Case, TriageLevel, Vitals } from '../../types/case'

/**
 * Aarogya (patient_intake) voice tool handlers.
 *
 * Aarogya is a PATIENT-FACING persona. Everything it says aloud is passed
 * through an output guard that BANS diagnostic phrases and triage vocabulary
 * (triage, red/orange/yellow/green, risk, score, urgency, any diagnosis).
 *
 * Handlers that compute or persist clinical judgment are therefore SILENT:
 * they store the data server-side and return a warm, neutral, non-diagnostic
 * acknowledgement. No handler ever throws — failures degrade to a graceful
 * spoken message.
 */

const NEUTRAL_NOTE = "Thank you, I've noted that for the doctor."
const NEUTRAL_CARE_TEAM = "Thank you. I've made a note of everything for the care team."

/** Resolve org id from context / session. */
function resolveOrgId(ctx: SessionContext, session?: VoiceSessionRecord): string | undefined {
  return ctx.organizationId ?? session?.organizationId
}

/** Resolve case id from context / session. */
function resolveCaseId(ctx: SessionContext, session?: VoiceSessionRecord): string | undefined {
  return ctx.caseId ?? session?.caseId
}

/** Resolve patient id from an explicit input, then context / session. */
function resolvePatientId(
  inputPatientId: string | undefined,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): string | undefined {
  return inputPatientId ?? ctx.patientId ?? session?.patientId
}

function actorId(ctx: SessionContext): string {
  return ctx.actorId ?? 'aarogya'
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. lookupReturningPatient
// ─────────────────────────────────────────────────────────────────────────────

export interface LookupReturningPatientInput {
  name?: string
  abhaId?: string
  patientId?: string
}

interface PatientListRow {
  id?: unknown
  name?: unknown
  abhaId?: unknown
}

function rowName(row: PatientListRow): string {
  return typeof row.name === 'string' ? row.name : ''
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** Very light fuzzy match: exact, contains, or shared-token overlap. */
function fuzzyNameMatch(query: string, candidate: string): boolean {
  const q = normalizeName(query)
  const c = normalizeName(candidate)
  if (!q || !c) return false
  if (q === c) return true
  if (c.includes(q) || q.includes(c)) return true
  const qTokens = q.split(' ').filter(Boolean)
  const cTokens = new Set(c.split(' ').filter(Boolean))
  return qTokens.some((t) => t.length >= 3 && cTokens.has(t))
}

function formatVisitDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'a previous date'
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
}

function neutralFactsSentence(patient: Patient): string {
  const facts: string[] = []
  if (patient.allergies && patient.allergies.length > 0) {
    facts.push(`Our records note you're allergic to ${patient.allergies.join(', ')}`)
  }
  if (patient.chronicConditions && patient.chronicConditions.length > 0) {
    facts.push(`our records mention ${patient.chronicConditions.join(', ')}`)
  }
  if (facts.length === 0) return ''
  return ` ${facts.join('; ')}.`
}

function buildReturningGreeting(patient: Patient, lastCase: Case | undefined): string {
  const facts = neutralFactsSentence(patient)
  if (lastCase && lastCase.createdAt) {
    return `Welcome back, ${patient.name}. It looks like your last visit was on ${formatVisitDate(
      lastCase.createdAt
    )}. Is today about that, or something new?${facts}`
  }
  return `Welcome back, ${patient.name}. It's good to hear from you again. What can I help you with today?${facts}`
}

export async function lookupReturningPatientHandler(
  input: LookupReturningPatientInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const orgId = resolveOrgId(ctx, session)

    // 1. Prefer an exact ABHA lookup.
    let patient: Patient | null = null
    if (input.abhaId) {
      patient = await patientService.lookupByAbha(input.abhaId, orgId)
    }

    // 2. Fall back to a fuzzy name match over the org's patient list.
    if (!patient && input.name && input.name.trim().length >= 2) {
      const rows = (await repository.listPatients(
        orgId ? { organizationId: orgId } : {}
      )) as PatientListRow[]
      const match = rows.find((row) => fuzzyNameMatch(input.name as string, rowName(row)))
      if (match && typeof match.id === 'string') {
        patient = await patientService.getPatient(match.id, orgId)
      }
    }

    if (!patient) {
      return "I don't see an existing record — I'll create a new one as we go."
    }

    // Fetch the most recent case for a warm, non-diagnostic greeting.
    let lastCase: Case | undefined
    try {
      const cases = await patientService.getPatientCases(patient.id, orgId)
      lastCase = [...cases].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )[0]
    } catch {
      lastCase = undefined
    }

    return buildReturningGreeting(patient, lastCase)
  } catch (err) {
    return `I'm having a little trouble pulling up your record right now (${toErrorMessage(
      err
    )}), but that's okay — I can help you as a new visit. What brings you in today?`
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. symptomDeepDive
// ─────────────────────────────────────────────────────────────────────────────

export interface SymptomDeepDiveInput {
  symptom: string
}

const SYMPTOM_QUESTION_BANK: Record<string, string[]> = {
  fever: [
    'how high the fever is',
    'whether it is continuous or comes and goes',
    'whether there are chills or rigors',
    'whether there are night sweats',
    'how many days it has been going on',
  ],
  'chest pain': [
    'the exact location — centre, left, or right',
    'whether it spreads to the arm, jaw, or back',
    'the character — sharp, pressing, or burning',
    'whether it gets worse on breathing or movement',
  ],
  headache: [
    'which side — left, right, or both',
    'the severity on a scale of one to ten',
    'whether there are any vision changes or sensitivity to light',
    'whether this is the worst headache ever experienced',
  ],
  'breathing difficulty': [
    'when it started',
    'whether it gets worse when lying down',
    'whether there is any wheezing',
  ],
  'abdominal pain': [
    'where in the abdomen the pain is',
    'whether it spreads anywhere',
    'whether there is any vomiting or loose motions',
    'when the last meal was',
  ],
}

const DEFAULT_QUESTIONS: string[] = [
  'when it started',
  'how long it has lasted',
  'the severity on a scale of one to ten',
  'what makes it better or worse',
]

function questionsForSymptom(symptom: string): string[] {
  const key = normalizeName(symptom)
  if (SYMPTOM_QUESTION_BANK[key]) return SYMPTOM_QUESTION_BANK[key]
  // Allow partial matches, e.g. "bad chest pain" → "chest pain".
  const partial = Object.keys(SYMPTOM_QUESTION_BANK).find((k) => key.includes(k))
  if (partial) return SYMPTOM_QUESTION_BANK[partial] as string[]
  return DEFAULT_QUESTIONS
}

export async function symptomDeepDiveHandler(input: SymptomDeepDiveInput): Promise<string> {
  try {
    const symptom = (input.symptom ?? '').trim()
    if (!symptom) {
      return 'Of course — could you tell me a little more about what you are feeling?'
    }
    const questions = questionsForSymptom(symptom)
    const list = questions.join('; ')
    return `Let's talk a bit more about the ${symptom}. Please ask, one at a time: ${list}.`
  } catch (err) {
    return `Let's talk a bit more about that. Please ask about when it started, how long it has lasted, how strong it feels, and what makes it better or worse. (${toErrorMessage(
      err
    )})`
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. calculateSymptomRiskScore  (SILENT)
// ─────────────────────────────────────────────────────────────────────────────

export interface CalculateSymptomRiskScoreInput {
  symptoms?: string[]
  durationDays?: number
  painSeverity?: number
}

const RED_PATTERNS: string[] = [
  'chest pain',
  'radiat',
  'breathless',
  'spo2',
  'altered conscious',
  'unconscious',
  'stroke',
  'seizure',
  'severe bleeding',
]

function symptomsText(symptoms: string[] | undefined): string {
  return (symptoms ?? []).join(' ').toLowerCase()
}

function computeTriageLevel(input: CalculateSymptomRiskScoreInput): TriageLevel {
  const text = symptomsText(input.symptoms)
  const pain = input.painSeverity ?? 0
  const duration = input.durationDays ?? 0

  const hasChestPain = text.includes('chest pain')
  const hasRadiation = /radiat/.test(text)
  const spo2Low = /spo2\s*(?:of\s*)?(\d{2,3})/.test(text)
    ? Number(text.match(/spo2\s*(?:of\s*)?(\d{2,3})/)?.[1] ?? '100') < 90
    : false

  const redHit =
    (hasChestPain && hasRadiation) ||
    spo2Low ||
    RED_PATTERNS.some((p) => p !== 'chest pain' && p !== 'radiat' && p !== 'spo2' && text.includes(p))

  if (redHit) return 'red'

  const highFeverRigors = /high fever/.test(text) && /rigor|chill/.test(text)
  const breathlessAtRest = /breathless/.test(text) && /rest|at rest/.test(text)
  if (highFeverRigors || pain >= 8 || breathlessAtRest || (/breathless/.test(text) && pain >= 8)) {
    return 'orange'
  }

  const moderateFever = /(moderate fever|fever)/.test(text)
  const coughLong = /cough/.test(text) && duration > 14
  if (moderateFever || (pain >= 4 && pain <= 7) || coughLong) {
    return 'yellow'
  }

  return 'green'
}

export async function calculateSymptomRiskScoreHandler(
  input: CalculateSymptomRiskScoreInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const computed = computeTriageLevel(input)
    const caseId = resolveCaseId(ctx, session)
    const orgId = resolveOrgId(ctx, session)

    if (caseId && orgId) {
      // SILENT persistence — never surfaced to the patient.
      await caseService.updateCase(caseId, { triageLevel: computed }, actorId(ctx), orgId)
    }

    return NEUTRAL_CARE_TEAM
  } catch {
    // Even on failure, keep the spoken output neutral and reassuring.
    return NEUTRAL_CARE_TEAM
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. captureVitalsFromPatient
// ─────────────────────────────────────────────────────────────────────────────

export interface CaptureVitalsFromPatientInput {
  patientId?: string
  bloodPressure?: string
  temperature?: string
  spo2?: string
  pulse?: string
}

function buildVitalsText(input: CaptureVitalsFromPatientInput): string {
  const parts: string[] = []
  if (input.bloodPressure) parts.push(`BP ${input.bloodPressure}`)
  if (input.pulse) parts.push(`pulse ${input.pulse}`)
  if (input.temperature) parts.push(`temperature ${input.temperature}`)
  if (input.spo2) parts.push(`spo2 ${input.spo2}`)
  return parts.join(', ')
}

export async function captureVitalsFromPatientHandler(
  input: CaptureVitalsFromPatientInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const text = buildVitalsText(input)
    if (!text) {
      return 'Thank you. Whenever you have those numbers ready, just read them out to me.'
    }

    const parsed = parseVitals(text)
    const caseId = resolveCaseId(ctx, session)
    const orgId = resolveOrgId(ctx, session)

    if (caseId && orgId) {
      const existing = await caseService.getCase(caseId, orgId)
      const entry: Vitals = {
        id: `VIT-${Date.now()}`,
        patientId: existing.patientId,
        caseId,
        recordedAt: new Date().toISOString(),
        recordedBy: 'aarogya-home',
        bpSystolic: parsed.bpSystolic ?? 0,
        bpDiastolic: parsed.bpDiastolic ?? 0,
        heartRate: parsed.heartRate ?? 0,
        respiratoryRate: 0,
        temperatureCelsius: parsed.temperatureCelsius ?? 0,
        spo2: parsed.spo2 ?? 0,
        weightKg: 0,
        heightCm: 0,
        bmi: 0,
      }

      await caseService.updateCase(
        caseId,
        { vitals: [...(existing.vitals ?? []), entry] },
        actorId(ctx),
        orgId
      )

      // If a critical flag is present, silently record a clinical note for the
      // care team — but the spoken reply stays neutral (no abnormality stated).
      if (parsed.criticalFlags.length > 0) {
        try {
          await healthRecordService.createEvent({
            patientId: existing.patientId,
            organizationId: orgId,
            eventType: 'clinical_note_added',
            summary: `Aarogya home vitals flagged for review: ${parsed.criticalFlags.join('; ')}`,
            clinicalData: {
              source: 'aarogya-home',
              raw: text,
              bpSystolic: parsed.bpSystolic,
              bpDiastolic: parsed.bpDiastolic,
              heartRate: parsed.heartRate,
              temperatureCelsius: parsed.temperatureCelsius,
              spo2: parsed.spo2,
              criticalFlags: parsed.criticalFlags,
            },
            caseId,
            voiceSessionId: session?.id,
            recordedBy: 'aarogya',
          })
        } catch {
          // Best-effort — never surfaced or thrown.
        }
      }
    }

    return 'Thank you for sharing those numbers with me. I have noted them down for the doctor.'
  } catch {
    return 'Thank you for sharing those numbers with me. I have noted them down for the doctor.'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. detectLanguageAndSwitch  (SILENT)
// ─────────────────────────────────────────────────────────────────────────────

export interface DetectLanguageAndSwitchInput {
  detectedLanguage: string
}

const LANGUAGE_CODE_MAP: Record<string, string> = {
  english: 'en',
  hindi: 'hi',
  bengali: 'bn',
  telugu: 'te',
  tamil: 'ta',
  marathi: 'mr',
  gujarati: 'gu',
  kannada: 'kn',
  malayalam: 'ml',
  punjabi: 'pa',
  odia: 'or',
  urdu: 'ur',
}

function toLanguageCode(name: string): string {
  const key = normalizeName(name)
  return LANGUAGE_CODE_MAP[key] ?? name
}

export async function detectLanguageAndSwitchHandler(
  input: DetectLanguageAndSwitchInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const patientId = resolvePatientId(undefined, ctx, session)
    const orgId = resolveOrgId(ctx, session)
    if (input.detectedLanguage && patientId && orgId) {
      await patientService.updatePatient(
        patientId,
        { language: toLanguageCode(input.detectedLanguage) },
        'aarogya',
        orgId
      )
    }
  } catch {
    // Best-effort; nothing spoken on failure.
  }
  // Prefer speaking nothing extra — the persona simply continues in-language.
  return ''
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. scheduleFollowUp
// ─────────────────────────────────────────────────────────────────────────────

export interface ScheduleFollowUpInput {
  patientId?: string
  days: number
  reason?: string
}

export async function scheduleFollowUpHandler(
  input: ScheduleFollowUpInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const days = Number.isFinite(input.days) ? input.days : 0
    const patientId = resolvePatientId(input.patientId, ctx, session)
    const orgId = resolveOrgId(ctx, session)
    const caseId = resolveCaseId(ctx, session)

    if (patientId && orgId) {
      await healthRecordService.createEvent({
        patientId,
        organizationId: orgId,
        eventType: 'clinical_note_added',
        summary: `Follow-up requested in ${days} days: ${input.reason ?? ''}`.trim(),
        clinicalData: { followUpInDays: days, reason: input.reason ?? '' },
        caseId,
        voiceSessionId: session?.id,
        recordedBy: 'aarogya',
      })
    }

    return `I've noted a follow-up in ${days} days for you.`
  } catch {
    return `I've noted a follow-up in ${input.days} days for you.`
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 7. collectInsuranceDetails
// ─────────────────────────────────────────────────────────────────────────────

export interface CollectInsuranceDetailsInput {
  patientId?: string
  schemeName?: string
  policyNumber?: string
  abhaId?: string
}

export async function collectInsuranceDetailsHandler(
  input: CollectInsuranceDetailsInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const patientId = resolvePatientId(input.patientId, ctx, session)
    const orgId = resolveOrgId(ctx, session)
    const caseId = resolveCaseId(ctx, session)

    if (input.abhaId && patientId && orgId) {
      try {
        await patientService.updatePatient(
          patientId,
          { abhaId: input.abhaId },
          'aarogya',
          orgId
        )
      } catch {
        // Best-effort — continue to record the event regardless.
      }
    }

    if (patientId && orgId) {
      await healthRecordService.createEvent({
        patientId,
        organizationId: orgId,
        eventType: 'clinical_note_added',
        summary: `Insurance / scheme details collected${
          input.schemeName ? `: ${input.schemeName}` : ''
        }`,
        clinicalData: {
          schemeName: input.schemeName ?? '',
          policyNumber: input.policyNumber ?? '',
          abhaId: input.abhaId ?? '',
        },
        caseId,
        voiceSessionId: session?.id,
        recordedBy: 'aarogya',
      })
    }

    return "Thank you, I've saved your insurance and scheme details for the visit."
  } catch {
    return "Thank you, I've saved your insurance and scheme details for the visit."
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 8. sendIntakeSummaryToDoctor  (SILENT)
// ─────────────────────────────────────────────────────────────────────────────

export type SendIntakeSummaryToDoctorInput = Record<string, never>

export async function sendIntakeSummaryToDoctorHandler(
  _input: SendIntakeSummaryToDoctorInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const patientId = resolvePatientId(undefined, ctx, session)
    const orgId = resolveOrgId(ctx, session)
    const caseId = resolveCaseId(ctx, session)

    if (patientId && orgId) {
      const transcript = session?.transcript ?? []
      const transcriptText = transcript.map((t) => `${t.speaker}: ${t.text}`).join('\n')

      let patientSnapshot: Record<string, unknown> = {}
      try {
        const patient = await patientService.getPatient(patientId, orgId)
        patientSnapshot = {
          name: patient.name,
          age: patient.age,
          gender: patient.gender,
          language: patient.language,
          allergies: patient.allergies,
          chronicConditions: patient.chronicConditions,
        }
      } catch {
        patientSnapshot = {}
      }

      await healthRecordService.createEvent({
        patientId,
        organizationId: orgId,
        eventType: 'intake_call',
        summary: 'Aarogya intake summary',
        clinicalData: {
          patient: patientSnapshot,
          structuredIntake: session?.structuredIntake ?? {},
          transcript: transcriptText,
        },
        caseId,
        voiceSessionId: session?.id,
        recordedBy: 'aarogya',
      })
    }

    return 'Thank you. The doctor will see everything I have noted.'
  } catch {
    return 'Thank you. The doctor will see everything I have noted.'
  }
}

// Neutral acknowledgement re-exported for callers that want a shared constant.
export { NEUTRAL_NOTE }
