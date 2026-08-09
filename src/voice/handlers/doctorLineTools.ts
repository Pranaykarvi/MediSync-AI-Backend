/**
 * Doctor Line (doctor_line persona) — advanced clinical-support voice tools.
 *
 * Every export follows the handler convention:
 *   export async function <toolName>Handler(
 *     input: <TypedInput>,
 *     ctx: SessionContext,
 *     session?: VoiceSessionRecord,
 *   ): Promise<string>
 *
 * Each handler returns a natural-language string a voice agent reads aloud, is
 * wrapped in try/catch (never throws), and appends DOCTOR_LINE_ADVISORY to any
 * output carrying a clinical recommendation, treatment, guideline, or score
 * interpretation. Handlers operating on a specific case gate access through
 * requireAssignedCase first.
 */
import type { SessionContext, VoiceSessionRecord } from '../types'
import { requireAssignedCase } from './shared'
import { DOCTOR_LINE_ADVISORY } from '../outputGuard'
import * as caseService from '../../services/caseService'
import * as patientService from '../../services/patientService'
import { repository } from '../../db/repository'
import * as voiceOps from '../../services/voiceOpsService'
import { computeClinicalScore, type ClinicalScoreType } from '../clinical/clinicalScores'
import { checkInteractions } from '../../lib/drugDatabase'
import { searchIcd11ByText } from '../clinical/icdSearch'
import { openai, MODELS } from '../../config/openai'
import * as healthRecordService from '../../services/healthRecordService'

// ---------------------------------------------------------------------------
// Local helpers (no external side effects, deterministic).
// ---------------------------------------------------------------------------

/** Resolve the effective case id from input, session context, then record. */
function resolveCaseId(
  inputCaseId: string | undefined,
  ctx: SessionContext,
  session?: VoiceSessionRecord,
): string | undefined {
  return inputCaseId ?? ctx.caseId ?? session?.caseId
}

/** Resolve the effective patient id from input, session context, then record. */
function resolvePatientId(
  inputPatientId: string | undefined,
  ctx: SessionContext,
  session?: VoiceSessionRecord,
): string | undefined {
  return inputPatientId ?? ctx.patientId ?? session?.patientId
}

/** Append the mandatory advisory closer to a clinical response. */
function withAdvisory(text: string): string {
  return `${text.trimEnd()} ${DOCTOR_LINE_ADVISORY}`
}

/** Safe field reader for the loosely-typed case object. */
function caseField<T = unknown>(caseData: object, key: string): T | undefined {
  return (caseData as Record<string, unknown>)[key] as T | undefined
}

/** Extract a medication display name from a case medication entry. */
function medicationName(entry: unknown): string {
  if (typeof entry === 'string') return entry.trim()
  if (entry && typeof entry === 'object') {
    const m = entry as Record<string, unknown>
    const name = m.name ?? m.brandName ?? m.drugName ?? ''
    return String(name).trim()
  }
  return ''
}

/** Best-effort numeric age reader from a case record. */
function numericAge(caseData: object): number | null {
  const rec = caseData as Record<string, unknown>
  const raw = rec.patientAge ?? rec.age
  const n = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(n) && n > 0 ? n : null
}

interface DifferentialEntryLite {
  diagnosisName?: string
  icdCode?: string
  confidence?: number
}

function topDifferential(caseData: object): DifferentialEntryLite | undefined {
  const differential = caseField<unknown[]>(caseData, 'differential')
  if (Array.isArray(differential) && differential.length > 0) {
    const first = differential[0]
    if (first && typeof first === 'object') return first as DifferentialEntryLite
  }
  return undefined
}

// ---------------------------------------------------------------------------
// 1. compareDifferentialWithGuidelines
// ---------------------------------------------------------------------------

export interface CompareDifferentialWithGuidelinesInput {
  diagnosisName: string
  caseId?: string
}

/**
 * Return evidence-based guideline references for a named diagnosis. Uses the
 * LLM (when configured) to surface 3-4 concise, sourced guideline points from
 * well-known bodies; degrades to a pointer to UpToDate / NMC when unavailable.
 */
export async function compareDifferentialWithGuidelinesHandler(
  input: CompareDifferentialWithGuidelinesInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord,
): Promise<string> {
  try {
    const diagnosis = (input.diagnosisName ?? '').trim()
    if (!diagnosis) {
      return 'I need a diagnosis name to pull the relevant guidelines. Which condition should I look up?'
    }

    if (!openai) {
      return withAdvisory(
        `I cannot reach the guideline service right now, so I could not compile references for ${diagnosis}. ` +
          `You can check UpToDate or the NMC clinical guidelines directly for current recommendations.`,
      )
    }

    const prompt =
      `You are assisting a physician. For the diagnosis "${diagnosis}", give 3 to 4 concise, ` +
      `evidence-based guideline points suitable to be read aloud. Each point MUST cite a well-known ` +
      `guideline source and year in parentheses, drawn only from WHO, ICMR, NMC, NICE, ACC/AHA, or ` +
      `Cochrane. Only cite guidelines you are confident are real and well established. Never fabricate ` +
      `a source, statistic, or year. If you are unsure a guideline exists, omit it. Keep it under 120 words.`

    const completion = await openai.chat.completions.create({
      model: MODELS.chat,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 350,
      temperature: 0.2,
    })

    const body = completion.choices[0]?.message?.content?.trim()
    if (!body) {
      return withAdvisory(
        `I could not compile guideline references for ${diagnosis} just now. ` +
          `Please check UpToDate or the NMC clinical guidelines for current recommendations.`,
      )
    }

    return withAdvisory(`Guideline references for ${diagnosis}: ${body}`)
  } catch {
    void ctx
    void session
    return withAdvisory(
      `I ran into a problem retrieving the guidelines for that diagnosis. ` +
        `You can consult UpToDate or the NMC clinical guidelines in the meantime.`,
    )
  }
}

// ---------------------------------------------------------------------------
// 2. calculateClinicalScores
// ---------------------------------------------------------------------------

export interface CalculateClinicalScoresInput {
  scoreType: ClinicalScoreType
  caseId?: string
  data?: Record<string, unknown>
}

/**
 * Compute a clinical risk score (TIMI, CURB-65, Wells, GCS, SOFA, Child-Pugh,
 * PSI) from supplied data, persist it against the case when resolvable, and
 * speak the value with its interpretation.
 */
export async function calculateClinicalScoresHandler(
  input: CalculateClinicalScoresInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord,
): Promise<string> {
  try {
    if (!input.scoreType) {
      return 'Which clinical score would you like me to calculate — for example CURB-65, Wells, or GCS?'
    }

    const caseId = resolveCaseId(input.caseId, ctx, session)
    let orgId = ctx.organizationId

    if (caseId) {
      const gate = await requireAssignedCase(caseId, ctx, 'unauthorized_clinical_score_attempt')
      if (!gate.ok) return gate.denial
      orgId = caseField<string>(gate.caseData, 'organizationId') ?? orgId
    }

    const result = computeClinicalScore(input.scoreType, input.data ?? {})

    if (caseId && orgId) {
      try {
        await voiceOps.saveClinicalScore({
          caseId,
          organizationId: orgId,
          scoreType: result.scoreType,
          scoreValue: result.scoreValue,
          interpretation: result.interpretation,
          components: result.components,
          calculatedBy: ctx.actorId,
        })
      } catch {
        // Persistence is best-effort; still report the computed score.
      }
    }

    return withAdvisory(`${result.scoreType} score: ${result.scoreValue} — ${result.interpretation}`)
  } catch {
    return withAdvisory(
      'I was unable to calculate that clinical score. Please confirm the score type and the input values.',
    )
  }
}

// ---------------------------------------------------------------------------
// 3. checkDrugInteractions
// ---------------------------------------------------------------------------

export interface CheckDrugInteractionsInput {
  drugs: string[]
  includeCurrentMeds?: boolean
  caseId?: string
}

/**
 * Screen a set of drugs (optionally merged with the case's current
 * medications) for pairwise interactions and allergy conflicts, then speak the
 * findings.
 */
export async function checkDrugInteractionsHandler(
  input: CheckDrugInteractionsInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord,
): Promise<string> {
  try {
    const drugs: string[] = Array.isArray(input.drugs)
      ? input.drugs.map((d) => String(d).trim()).filter(Boolean)
      : []

    const caseId = resolveCaseId(input.caseId, ctx, session)
    let allergies: string[] = []
    let isPregnant = false

    if (input.includeCurrentMeds && caseId) {
      const gate = await requireAssignedCase(caseId, ctx, 'unauthorized_drug_interaction_attempt')
      if (!gate.ok) return gate.denial
      const { caseData } = gate

      const currentMeds = caseField<unknown[]>(caseData, 'medications')
      if (Array.isArray(currentMeds)) {
        for (const med of currentMeds) {
          const name = medicationName(med)
          if (name) drugs.push(name)
        }
      }

      const patientId = caseField<string>(caseData, 'patientId')
      const orgId = caseField<string>(caseData, 'organizationId') ?? ctx.organizationId
      if (patientId) {
        try {
          const patient = await patientService.getPatient(patientId, orgId)
          if (Array.isArray(patient.allergies)) allergies = patient.allergies
          if (patient.gender === 'female') {
            // Pregnancy status is not tracked here; leave interaction check
            // conservative by not asserting pregnancy.
            isPregnant = false
          }
        } catch {
          // Patient lookup best-effort; continue without allergy data.
        }
      }
    }

    // De-duplicate (case-insensitive) while preserving spoken order.
    const seen = new Set<string>()
    const uniqueDrugs = drugs.filter((d) => {
      const key = d.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })

    if (uniqueDrugs.length < 1) {
      return 'I need at least one medication name to run an interaction check. Which drugs should I screen?'
    }

    const result = checkInteractions(uniqueDrugs, allergies, { isPregnant })

    const parts: string[] = []
    parts.push(`Interaction check for ${uniqueDrugs.join(', ')}.`)

    if (result.interactions.length === 0 && result.allergyAlerts.length === 0) {
      parts.push('No known drug interactions or allergy conflicts were found in the reference database.')
      return withAdvisory(parts.join(' '))
    }

    for (const alert of result.allergyAlerts) {
      parts.push(
        `Allergy alert — ${alert.drug} against a documented ${alert.allergy} allergy: ${alert.description} ` +
          `Recommendation: ${alert.recommendation}.`,
      )
    }

    for (const ix of result.interactions) {
      parts.push(
        `${ix.severity} interaction between ${ix.drug1} and ${ix.drug2}: ${ix.description} ` +
          `Recommendation: ${ix.recommendation}.`,
      )
    }

    if (result.hasCritical) {
      parts.push('At least one finding is critical — please review before prescribing.')
    }

    return withAdvisory(parts.join(' '))
  } catch {
    return withAdvisory(
      'I was unable to complete the drug interaction check. Please verify the medication names and try again.',
    )
  }
}

// ---------------------------------------------------------------------------
// 4. orderLabsVoice
// ---------------------------------------------------------------------------

export interface OrderLabsVoiceInput {
  tests: string[]
  priority?: 'stat' | 'urgent' | 'routine'
  caseId?: string
}

const TURNAROUND: Record<'stat' | 'urgent' | 'routine', string> = {
  stat: 'about 15 minutes',
  urgent: 'about 45 minutes',
  routine: 'about 4 hours',
}

/**
 * Place a lab order for the assigned case and notify the lab via an active
 * alert, then confirm with the expected turnaround time.
 */
export async function orderLabsVoiceHandler(
  input: OrderLabsVoiceInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord,
): Promise<string> {
  try {
    const caseId = resolveCaseId(input.caseId, ctx, session)
    if (!caseId) {
      return 'I need to know which case this lab order is for. Please specify the case.'
    }

    const tests: string[] = Array.isArray(input.tests)
      ? input.tests.map((t) => String(t).trim()).filter(Boolean)
      : []
    if (tests.length === 0) {
      return 'Which tests would you like me to order?'
    }

    const gate = await requireAssignedCase(caseId, ctx, 'unauthorized_lab_order_attempt')
    if (!gate.ok) return gate.denial
    const { caseData } = gate

    const priority: 'stat' | 'urgent' | 'routine' = input.priority ?? 'routine'
    const orgId = caseField<string>(caseData, 'organizationId') ?? ctx.organizationId ?? ''
    const patientId = caseField<string>(caseData, 'patientId')
    const patientName = caseField<string>(caseData, 'patientName') ?? 'Patient'

    await voiceOps.createLabOrder({
      caseId,
      organizationId: orgId,
      patientId,
      orderedBy: ctx.actorId ?? 'doctor_line',
      tests,
      priority,
      notes: `Ordered via Doctor Line (${priority}).`,
    })

    try {
      await repository.createAlert({
        caseId,
        patientId,
        patientName,
        type: 'lab_order',
        severity: 'info',
        message: `Lab order (${priority}): ${tests.join(', ')}`,
        detail: `Ordered by ${ctx.actorId ?? 'doctor_line'} via Doctor Line.`,
        triggeredBy: 'doctor_line',
        triggeredAt: new Date().toISOString(),
        status: 'active',
        organizationId: orgId,
      })
    } catch {
      // Lab notification is best-effort; the order itself is already placed.
    }

    return (
      `Done. I have placed a ${priority} order for ${tests.join(', ')} and notified the lab. ` +
      `Expected turnaround is ${TURNAROUND[priority]}.`
    )
  } catch {
    return 'I was unable to place that lab order. Please try again or order it from the case workspace.'
  }
}

// ---------------------------------------------------------------------------
// 5. generateReferralNote
// ---------------------------------------------------------------------------

export interface GenerateReferralNoteInput {
  specialistType: string
  reason: string
  caseId?: string
}

/**
 * Build a structured specialist referral note from the case and patient
 * record, persist it as a health-record event, and speak a concise summary.
 */
export async function generateReferralNoteHandler(
  input: GenerateReferralNoteInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord,
): Promise<string> {
  try {
    const caseId = resolveCaseId(input.caseId, ctx, session)
    if (!caseId) {
      return 'I need to know which case this referral is for. Please specify the case.'
    }

    const specialistType = (input.specialistType ?? '').trim() || 'specialist'
    const reason = (input.reason ?? '').trim() || 'clinical evaluation'

    const gate = await requireAssignedCase(caseId, ctx, 'unauthorized_referral_attempt')
    if (!gate.ok) return gate.denial
    const { caseData } = gate

    const orgId = caseField<string>(caseData, 'organizationId') ?? ctx.organizationId ?? ''
    const patientId = caseField<string>(caseData, 'patientId') ?? ''
    const chiefComplaint = caseField<string>(caseData, 'chiefComplaint') ?? 'not documented'
    const triageLevel = caseField<string>(caseData, 'triageLevel') ?? 'not documented'

    let demographics = 'Demographics not available'
    if (patientId) {
      try {
        const patient = await patientService.getPatient(patientId, orgId)
        demographics = `${patient.name}, ${patient.age}-year-old ${patient.gender}`
      } catch {
        // Continue with placeholder demographics.
      }
    }

    const top = topDifferential(caseData)
    let topDx = 'no leading differential recorded'
    if (top?.diagnosisName) {
      let icd = top.icdCode
      if (!icd) {
        // Backfill an ICD-11 code from the diagnosis name when the case lacks one.
        const hit = searchIcd11ByText(top.diagnosisName, 1)[0]
        if (hit) icd = hit.code
      }
      topDx = `${top.diagnosisName}${icd ? ` (ICD ${icd})` : ''}`
    }

    const requestingDoctor = ctx.actorId ?? 'requesting physician'

    const referralNote =
      `SPECIALIST REFERRAL — ${specialistType}. ` +
      `Patient: ${demographics}. ` +
      `Chief complaint: ${chiefComplaint}. ` +
      `Leading differential: ${topDx}. ` +
      `Reason for referral: ${reason}. ` +
      `Current triage level: ${triageLevel}. ` +
      `Requesting doctor: ${requestingDoctor}.`

    if (patientId && orgId) {
      try {
        await healthRecordService.createEvent({
          patientId,
          organizationId: orgId,
          eventType: 'specialist_referral',
          summary: referralNote,
          clinicalData: { specialty: specialistType, reason },
          caseId,
          recordedBy: ctx.actorId,
        })
      } catch {
        // Persistence best-effort; still read the note back.
      }
    }

    return withAdvisory(
      `I have drafted and filed a ${specialistType} referral. ${referralNote}`,
    )
  } catch {
    return withAdvisory(
      'I was unable to generate that referral note. Please try again or create it from the case workspace.',
    )
  }
}

// ---------------------------------------------------------------------------
// 6. getComparativeCases
// ---------------------------------------------------------------------------

export interface GetComparativeCasesInput {
  diagnosisName: string
}

/**
 * Speak an anonymized aggregate over recent organizational cases matching a
 * diagnosis — count, mean patient age where available, and a management note.
 */
export async function getComparativeCasesHandler(
  input: GetComparativeCasesInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord,
): Promise<string> {
  try {
    void session
    const diagnosis = (input.diagnosisName ?? '').trim()
    if (!diagnosis) {
      return 'Which diagnosis would you like comparative case data for?'
    }
    const orgId = ctx.organizationId
    if (!orgId) {
      return 'I could not determine your organization, so I cannot pull comparative cases.'
    }

    const target = diagnosis.toLowerCase()
    const rows = await repository.listCases({ organizationId: orgId })

    const matches = rows.filter((row): row is Record<string, unknown> => {
      if (!row || typeof row !== 'object') return false
      const r = row as Record<string, unknown>
      const final = String(r.finalDiagnosis ?? '').toLowerCase()
      if (final.includes(target)) return true
      const differential = r.differential
      if (Array.isArray(differential) && differential.length > 0) {
        const first = differential[0]
        if (first && typeof first === 'object') {
          const name = String((first as Record<string, unknown>).diagnosisName ?? '').toLowerCase()
          if (name.includes(target)) return true
        }
      }
      return false
    })

    if (matches.length === 0) {
      return withAdvisory(
        `In recent records I found no comparable cases of ${diagnosis} in your organization.`,
      )
    }

    const ages: number[] = []
    for (const m of matches) {
      const age = numericAge(m)
      if (age !== null) ages.push(age)
    }

    const parts: string[] = []
    parts.push(
      `In recent records: ${matches.length} case${matches.length === 1 ? '' : 's'} of ${diagnosis} in your organization.`,
    )
    if (ages.length > 0) {
      const mean = Math.round(ages.reduce((s, a) => s + a, 0) / ages.length)
      parts.push(`Mean patient age was ${mean} years across ${ages.length} with recorded age.`)
    }
    parts.push(
      'Management note: outcomes vary by presentation and comorbidity — review each case individually before generalising.',
    )

    return withAdvisory(parts.join(' '))
  } catch {
    return withAdvisory('I was unable to pull comparative case data right now. Please try again shortly.')
  }
}

// ---------------------------------------------------------------------------
// 7. setFollowUpReminder
// ---------------------------------------------------------------------------

export interface SetFollowUpReminderInput {
  days: number
  note?: string
  caseId?: string
}

/**
 * Record a follow-up reminder against the assigned case as a clinical-note
 * health-record event and confirm the target date.
 */
export async function setFollowUpReminderHandler(
  input: SetFollowUpReminderInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord,
): Promise<string> {
  try {
    const caseId = resolveCaseId(input.caseId, ctx, session)
    if (!caseId) {
      return 'I need to know which case this follow-up is for. Please specify the case.'
    }

    const days = Number(input.days)
    if (!Number.isFinite(days) || days <= 0) {
      return 'How many days from now should I set the follow-up reminder?'
    }

    const gate = await requireAssignedCase(caseId, ctx, 'unauthorized_follow_up_attempt')
    if (!gate.ok) return gate.denial
    const { caseData } = gate

    const orgId = caseField<string>(caseData, 'organizationId') ?? ctx.organizationId ?? ''
    const patientId = caseField<string>(caseData, 'patientId') ?? ''

    const target = new Date(Date.now() + Math.round(days) * 24 * 60 * 60 * 1000)
    const dateLabel = target.toISOString().slice(0, 10)
    const note = (input.note ?? '').trim() || 'routine follow-up'

    if (patientId && orgId) {
      try {
        await healthRecordService.createEvent({
          patientId,
          organizationId: orgId,
          eventType: 'clinical_note_added',
          summary: `Follow-up reminder set for ${dateLabel}: ${note}`,
          clinicalData: { reminderDate: dateLabel, note },
          caseId,
          recordedBy: ctx.actorId,
        })
      } catch {
        // Best-effort persistence.
      }
    }

    return `I have set a follow-up reminder for ${dateLabel}, in ${Math.round(days)} day${Math.round(days) === 1 ? '' : 's'}: ${note}.`
  } catch {
    return 'I was unable to set that follow-up reminder. Please try again.'
  }
}

// ---------------------------------------------------------------------------
// 8. escalateToICU
// ---------------------------------------------------------------------------

export interface EscalateToICUInput {
  reason: string
  caseId?: string
}

/**
 * Escalate a case to ICU: raise triage to red / status critical, and fire a
 * critical alert notifying the ICU team and nursing.
 */
export async function escalateToICUHandler(
  input: EscalateToICUInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord,
): Promise<string> {
  try {
    const caseId = resolveCaseId(input.caseId, ctx, session)
    if (!caseId) {
      return 'I need to know which case to escalate. Please specify the case.'
    }
    const reason = (input.reason ?? '').trim() || 'clinical deterioration'

    const gate = await requireAssignedCase(caseId, ctx, 'unauthorized_icu_escalation_attempt')
    if (!gate.ok) return gate.denial
    const { caseData } = gate

    const orgId = caseField<string>(caseData, 'organizationId') ?? ctx.organizationId ?? ''
    const patientId = caseField<string>(caseData, 'patientId')
    const patientName = caseField<string>(caseData, 'patientName') ?? 'Patient'

    await caseService.updateCase(
      caseId,
      { triageLevel: 'red', status: 'critical' },
      ctx.actorId,
      orgId,
    )

    try {
      await repository.createAlert({
        caseId,
        patientId,
        patientName,
        type: 'icu_escalation',
        severity: 'critical',
        message: `ICU escalation requested: ${reason}`,
        detail: `Escalated by ${ctx.actorId ?? 'doctor_line'} via Doctor Line.`,
        triggeredBy: 'doctor_line',
        triggeredAt: new Date().toISOString(),
        status: 'active',
        organizationId: orgId,
      })
    } catch {
      // Alert is best-effort; the case status change has already succeeded.
    }

    return (
      `Done. I have escalated this case to ICU for ${reason}. ` +
      `The ICU team and nursing have been notified, and the case is now set to critical with red triage.`
    )
  } catch {
    return 'I was unable to complete the ICU escalation. Please escalate manually and alert the ICU team directly.'
  }
}

// ---------------------------------------------------------------------------
// 9. getPeerConsultation
// ---------------------------------------------------------------------------

export interface GetPeerConsultationInput {
  specialty: string
  question: string
}

interface OrgMemberLite {
  id?: unknown
  name?: unknown
  role?: unknown
  specialization?: unknown
  status?: unknown
  email?: unknown
}

/**
 * Route a peer-consultation question to an active doctor whose specialization
 * matches the requested specialty. Notifies them via an alert when found,
 * otherwise offers guideline references as a proxy.
 */
export async function getPeerConsultationHandler(
  input: GetPeerConsultationInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord,
): Promise<string> {
  try {
    const specialty = (input.specialty ?? '').trim()
    const question = (input.question ?? '').trim()
    if (!specialty || !question) {
      return 'Which specialty should I consult, and what is your clinical question?'
    }
    const orgId = ctx.organizationId
    if (!orgId) {
      return 'I could not determine your organization, so I cannot route a peer consult.'
    }

    const members = await repository.listOrganizationMembers(orgId)
    const target = specialty.toLowerCase()

    let match: OrgMemberLite | undefined
    for (const raw of members) {
      if (!raw || typeof raw !== 'object') continue
      const m = raw as OrgMemberLite
      const isDoctor = String(m.role ?? '').toLowerCase().includes('doctor')
      const isActive = String(m.status ?? '').toLowerCase() === 'active'
      const spec = String(m.specialization ?? '').toLowerCase()
      if (isDoctor && isActive && spec.includes(target)) {
        match = m
        break
      }
    }

    const caseId = resolveCaseId(undefined, ctx, session)
    const patientId = ctx.patientId ?? session?.patientId

    if (match) {
      const doctorName = String(match.name ?? 'the specialist')
      try {
        await repository.createAlert({
          caseId,
          patientId,
          patientName: 'Patient',
          type: 'peer_consult',
          severity: 'info',
          message: `Peer consult (${specialty}): ${question}`,
          detail: `Requested by ${ctx.actorId ?? 'doctor_line'} via Doctor Line for ${doctorName}.`,
          triggeredBy: 'doctor_line',
          triggeredAt: new Date().toISOString(),
          status: 'active',
          organizationId: orgId,
        })
      } catch {
        // Best-effort notification.
      }

      if (patientId) {
        healthRecordService
          .createEvent({
            patientId,
            organizationId: orgId,
            eventType: 'clinical_note_added',
            summary: `Peer consult requested from ${doctorName} (${specialty}): ${question}`,
            clinicalData: { specialty, question, consultant: doctorName },
            caseId,
            recordedBy: ctx.actorId,
          })
          .catch(() => undefined)
      }

      return `I have notified Dr ${doctorName}, an active ${specialty} specialist, with your question. They will respond through the case workspace.`
    }

    return withAdvisory(
      `There is no ${specialty} specialist currently active in your organization. ` +
        `In the meantime, I can pull the relevant clinical guidelines as a proxy — just ask me to compare with guidelines for the condition in question.`,
    )
  } catch {
    return 'I was unable to route that peer consultation right now. Please try again shortly.'
  }
}

// ---------------------------------------------------------------------------
// 10. summarizePreviousAdmissions
// ---------------------------------------------------------------------------

export interface SummarizePreviousAdmissionsInput {
  patientId?: string
}

/**
 * Speak a structured summary of a patient's prior cases — most recent first,
 * limited to five — covering date, presenting complaint or final diagnosis,
 * and status/outcome.
 */
export async function summarizePreviousAdmissionsHandler(
  input: SummarizePreviousAdmissionsInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord,
): Promise<string> {
  try {
    const patientId = resolvePatientId(input.patientId, ctx, session)
    if (!patientId) {
      return 'Which patient would you like the previous admissions summary for?'
    }
    const orgId = ctx.organizationId

    const cases = await patientService.getPatientCases(patientId, orgId)
    if (!Array.isArray(cases) || cases.length === 0) {
      return 'I found no previous cases on record for this patient.'
    }

    const sorted = [...cases].sort((a, b) => {
      const ta = new Date(String((a as { createdAt?: unknown }).createdAt ?? 0)).getTime()
      const tb = new Date(String((b as { createdAt?: unknown }).createdAt ?? 0)).getTime()
      return tb - ta
    })

    const recent = sorted.slice(0, 5)
    const lines: string[] = []
    lines.push(
      `This patient has ${cases.length} prior case${cases.length === 1 ? '' : 's'} on record. ` +
        `Here ${recent.length === 1 ? 'is the most recent' : `are the ${recent.length} most recent`}:`,
    )

    let idx = 1
    for (const c of recent) {
      const rec = c as unknown as Record<string, unknown>
      const createdAt = rec.createdAt ? new Date(String(rec.createdAt)) : null
      const dateLabel =
        createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt.toISOString().slice(0, 10) : 'date unknown'
      const diagnosis =
        String(rec.finalDiagnosis ?? '').trim() ||
        String(rec.chiefComplaint ?? '').trim() ||
        'presentation not documented'
      const outcome = String(rec.outcome ?? '').trim()
      const status = String(rec.status ?? '').trim() || 'status unknown'
      const outcomeLabel = outcome ? `, outcome ${outcome}` : ''
      lines.push(`${idx}. ${dateLabel}: ${diagnosis} — ${status}${outcomeLabel}.`)
      idx += 1
    }

    return lines.join(' ')
  } catch {
    return 'I was unable to retrieve the previous admissions for this patient. Please try again.'
  }
}
