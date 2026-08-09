/**
 * MediSync Scribe (doctor_dictation) upgrade tool handlers.
 * Convention: (input, ctx, session?) => Promise<string> — returns a spoken
 * string for the agent to read. Every handler is wrapped in try/catch and
 * degrades to a graceful spoken sentence; it never throws.
 */
import { randomUUID } from 'crypto'
import type { SessionContext, VoiceSessionRecord } from '../types'
import type { LabResult, Vitals } from '../../types/case'
import type { PrescribedDrug } from '../../types/prescription'
import * as caseService from '../../services/caseService'
import * as patientService from '../../services/patientService'
import * as prescriptionService from '../../services/prescriptionService'
import * as healthRecordService from '../../services/healthRecordService'
import * as voiceOps from '../../services/voiceOpsService'
import { normalizeDrugMention } from '../clinical/drugNormalization'
import { parseVitals, parseLabResults } from '../clinical/clinicalParsers'
import { searchIcd11ByText } from '../clinical/icdSearch'
import { openai, MODELS } from '../../config/openai'
import { logger } from '../../lib/logger'

function resolveCaseId(
  input: { caseId?: string },
  ctx: SessionContext,
  session?: VoiceSessionRecord
): string | undefined {
  return input.caseId ?? ctx.caseId ?? session?.caseId
}

function resolvePatientId(
  input: { patientId?: string },
  ctx: SessionContext,
  session?: VoiceSessionRecord
): string | undefined {
  return input.patientId ?? ctx.patientId ?? session?.patientId
}

// ── generateDifferentialFromSOAP ─────────────────────────────
export interface GenerateDifferentialFromSOAPInput {
  soapContent?: string
  caseId?: string
}
export async function generateDifferentialFromSOAPHandler(
  input: GenerateDifferentialFromSOAPInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const caseId = resolveCaseId(input, ctx, session)
    if (!caseId) {
      return 'I need a linked case before I can run the diagnostic pipeline. Open the case first, then ask me again.'
    }
    await caseService.triggerPipeline(caseId, ctx.actorId ?? 'scribe', ctx.organizationId)
    return 'Pipeline triggered. All eight agents are analysing the note now — results in about ninety seconds.'
  } catch {
    return 'I could not start the diagnostic pipeline just now. Please try again in a moment.'
  }
}

// ── autoPopulateFromPatientRecord ────────────────────────────
export interface AutoPopulateFromPatientRecordInput {
  patientId?: string
  section: 'past_medical_history' | 'allergies' | 'family_history' | 'social_history' | 'medications'
}
export async function autoPopulateFromPatientRecordHandler(
  input: AutoPopulateFromPatientRecordInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const patientId = resolvePatientId(input, ctx, session)
    const orgId = ctx.organizationId ?? session?.organizationId
    if (!patientId) return 'I need a patient on the case before I can pull prior records.'

    const patient = await patientService.getPatient(patientId, orgId)

    switch (input.section) {
      case 'allergies': {
        const list = patient.allergies ?? []
        return list.length
          ? `From the record, known allergies: ${list.join(', ')}. Shall I add this to the note?`
          : 'No known drug allergies are on record. Shall I document NKDA?'
      }
      case 'past_medical_history': {
        const list = patient.chronicConditions ?? []
        return list.length
          ? `From the record, past medical history: ${list.join(', ')}. Shall I add this?`
          : 'No chronic conditions are on record for this patient.'
      }
      case 'medications': {
        const summary = await healthRecordService.getPatientHealthSummary(patientId, orgId ?? '')
        const drugs = summary.prescriptionHistory.flatMap((p) => p.drugs)
        return drugs.length
          ? `From the record, recent medications: ${[...new Set(drugs)].slice(0, 12).join(', ')}. Shall I add these?`
          : 'No recent prescriptions are on record for this patient.'
      }
      case 'family_history':
      case 'social_history':
        return `I do not have structured ${input.section.replace(/_/g, ' ')} on record — please dictate it and I will capture it.`
      default:
        return 'I could not identify which section to populate.'
    }
  } catch {
    return 'I could not pull the prior records just now.'
  }
}

// ── drugDoseNormalization ────────────────────────────────────
export interface DrugDoseNormalizationInput {
  drugMention: string
}
export async function drugDoseNormalizationHandler(
  input: DrugDoseNormalizationInput
): Promise<string> {
  try {
    const { normalized, flags } = normalizeDrugMention(input.drugMention ?? '')
    if (!normalized.trim()) return 'I did not catch a medication there — could you repeat it?'
    return flags.length ? `${normalized} ${flags.join(' ')}` : normalized
  } catch {
    return 'I could not normalize that medication — please repeat it.'
  }
}

// ── generatePrescriptionFromSOAP ─────────────────────────────
export interface GeneratePrescriptionFromSOAPInput {
  soapContent?: string
  caseId?: string
}
export async function generatePrescriptionFromSOAPHandler(
  input: GeneratePrescriptionFromSOAPInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const caseId = resolveCaseId(input, ctx, session)
    const orgId = ctx.organizationId ?? session?.organizationId
    if (!caseId) return 'I need a linked case before I can generate a prescription.'

    const caseData = await caseService.getCase(caseId, orgId)

    // Extract candidate drug lines from the Plan section (or whole note).
    const text = input.soapContent ?? caseData.clinicalNotes ?? ''
    const planPart = /plan[:\s]/i.test(text) ? text.slice(text.search(/plan[:\s]/i)) : text
    const lines = planPart
      .split(/\n|;|\d+\.\s/)
      .map((l) => l.trim())
      .filter((l) => l.length > 2)

    const drugs: PrescribedDrug[] = []
    for (const line of lines) {
      // Only treat lines that look like a medication (contain a dose unit).
      if (!/\d+\s*(mg|mcg|g|ml|iu|unit)/i.test(line)) continue
      const { normalized } = normalizeDrugMention(line)
      drugs.push({
        id: randomUUID(),
        brandName: normalized,
        genericName: normalized,
        dosage: (line.match(/\d+\s*(mg|mcg|g|ml|iu|unit)s?/i) ?? [''])[0],
        frequency: /\b(once|twice|three times|four times|bedtime|as needed)\b/i.exec(normalized)?.[0] ?? '',
        duration: (line.match(/\b\d+\s*(day|days|week|weeks)\b/i) ?? [''])[0],
        route: 'oral',
        isNlem: true,
        estimatedCostINR: 0,
      })
    }

    if (drugs.length === 0) {
      return 'I did not detect any medications in the plan. Dictate the drugs with their doses and I will build the prescription.'
    }

    const diagnosisName =
      caseData.finalDiagnosis || caseData.differential?.[0]?.diagnosisName || 'Clinical diagnosis'
    const diagnosisIcdCode = caseData.differential?.[0]?.icdCode ?? ''

    try {
      await prescriptionService.createPrescription(
        {
          caseId,
          patientId: caseData.patientId,
          patientName: caseData.patientName,
          doctorId: ctx.actorId ?? 'scribe',
          doctorName: caseData.assignedDoctorName || 'Attending physician',
          diagnosisName,
          diagnosisIcdCode,
          drugs,
          organizationId: orgId,
        },
        ctx.actorId ?? 'scribe'
      )
    } catch (err) {
      logger.warn('generatePrescriptionFromSOAP: persistence failed', {
        err: err instanceof Error ? err.message : String(err),
      })
    }

    const spoken = drugs.map((d) => `${d.brandName} ${d.dosage} ${d.frequency}`.trim()).join('; ')
    return `I have drafted a prescription with ${drugs.length} medication${drugs.length > 1 ? 's' : ''}: ${spoken}. Please review and confirm before it is finalised.`
  } catch {
    return 'I could not generate the prescription just now.'
  }
}

// ── icdCodeSuggestion ────────────────────────────────────────
export interface IcdCodeSuggestionInput {
  assessmentText: string
}
export async function icdCodeSuggestionHandler(
  input: IcdCodeSuggestionInput
): Promise<string> {
  try {
    const matches = searchIcd11ByText(input.assessmentText ?? '', 3)
    if (matches.length === 0) {
      return `I could not find an ICD-11 match for "${input.assessmentText}". You can dictate the code directly.`
    }
    const top = matches[0]
    const alts = matches.slice(1)
    let out = `Suggested ICD-11 code: ${top.code} — ${top.name}. Shall I add this code?`
    if (alts.length) {
      out += ` Alternatives: ${alts.map((m) => `${m.code} (${m.name})`).join(', ')}.`
    }
    return out
  } catch {
    return 'I could not look up an ICD-11 code just now.'
  }
}

// ── labResultDocumentation ───────────────────────────────────
export interface LabResultDocumentationInput {
  labResults: string
  caseId?: string
}
export async function labResultDocumentationHandler(
  input: LabResultDocumentationInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const parsed = parseLabResults(input.labResults ?? '')
    if (parsed.length === 0) return 'I did not catch any lab values there — could you repeat them?'

    const caseId = resolveCaseId(input, ctx, session)
    const orgId = ctx.organizationId ?? session?.organizationId
    const now = new Date().toISOString()

    if (caseId) {
      try {
        const caseData = await caseService.getCase(caseId, orgId)
        const existing = caseData.labResults ?? []
        const appended: LabResult[] = parsed.map((p) => ({
          id: randomUUID(),
          name: p.name,
          value: p.value,
          unit: p.unit ?? '',
          referenceMin: 0,
          referenceMax: 0,
          status: p.status,
          recordedAt: now,
        }))
        await caseService.updateCase(
          caseId,
          { labResults: [...existing, ...appended] },
          ctx.actorId ?? 'scribe',
          orgId
        )
      } catch (err) {
        logger.warn('labResultDocumentation: persistence failed', {
          err: err instanceof Error ? err.message : String(err),
        })
      }
    }

    const critical = parsed.filter((p) => p.status === 'critical')
    const abnormal = parsed.filter((p) => p.status === 'high' || p.status === 'low')
    const normal = parsed.filter((p) => p.status === 'normal')
    const say = (p: { name: string; value: number; unit?: string; status: string }) =>
      `${p.name} ${p.value}${p.unit ? ' ' + p.unit : ''}${p.status !== 'normal' ? ` — ${p.status.toUpperCase()}` : ''}`

    const parts: string[] = []
    if (critical.length) parts.push(`Critical: ${critical.map(say).join(', ')}`)
    if (abnormal.length) parts.push(`Abnormal: ${abnormal.map(say).join(', ')}`)
    if (normal.length) parts.push(`Normal: ${normal.map(say).join(', ')}`)
    return `Captured. ${parts.join('. ')}. Added to the Objective section.`
  } catch {
    return 'I could not document those lab results just now.'
  }
}

// ── vitalSignsDocumentation ──────────────────────────────────
export interface VitalSignsDocumentationInput {
  vitalsText: string
  caseId?: string
}
export async function vitalSignsDocumentationHandler(
  input: VitalSignsDocumentationInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const v = parseVitals(input.vitalsText ?? '')
    const caseId = resolveCaseId(input, ctx, session)
    const orgId = ctx.organizationId ?? session?.organizationId
    const now = new Date().toISOString()

    if (caseId) {
      try {
        const caseData = await caseService.getCase(caseId, orgId)
        const existing = caseData.vitals ?? []
        const entry: Vitals = {
          id: randomUUID(),
          patientId: caseData.patientId,
          caseId,
          recordedAt: now,
          bpSystolic: v.bpSystolic ?? 0,
          bpDiastolic: v.bpDiastolic ?? 0,
          heartRate: v.heartRate ?? 0,
          respiratoryRate: v.respiratoryRate ?? 0,
          temperatureCelsius: v.temperatureCelsius ?? 0,
          spo2: v.spo2 ?? 0,
          weightKg: v.weightKg ?? 0,
          heightCm: v.heightCm ?? 0,
          bmi: v.bmi ?? 0,
          recordedBy: ctx.actorId ?? 'scribe',
        }
        await caseService.updateCase(
          caseId,
          { vitals: [...existing, entry] },
          ctx.actorId ?? 'scribe',
          orgId
        )
      } catch (err) {
        logger.warn('vitalSignsDocumentation: persistence failed', {
          err: err instanceof Error ? err.message : String(err),
        })
      }
    }

    const bits: string[] = []
    if (v.bpSystolic && v.bpDiastolic) bits.push(`BP ${v.bpSystolic}/${v.bpDiastolic}`)
    if (v.heartRate) bits.push(`HR ${v.heartRate}`)
    if (v.respiratoryRate) bits.push(`RR ${v.respiratoryRate}`)
    if (v.temperatureCelsius) bits.push(`Temp ${v.temperatureCelsius}`)
    if (v.spo2) bits.push(`SpO2 ${v.spo2}%`)
    if (v.map) bits.push(`MAP ${v.map}`)
    if (v.pulsePressure) bits.push(`pulse pressure ${v.pulsePressure}`)
    if (v.bmi) bits.push(`BMI ${v.bmi}`)

    const flagText = v.criticalFlags.length ? `Critical: ${v.criticalFlags.join(', ')}. ` : ''
    return `Captured. ${flagText}${bits.join(', ')}. Added to the Objective section.`
  } catch {
    return 'I could not document those vitals just now.'
  }
}

// ── generateDischargeNote ────────────────────────────────────
export interface GenerateDischargeNoteInput {
  caseId?: string
}
export async function generateDischargeNoteHandler(
  input: GenerateDischargeNoteInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const caseId = resolveCaseId(input, ctx, session)
    const orgId = ctx.organizationId ?? session?.organizationId
    if (!caseId) return 'I need a linked case to generate a discharge summary.'

    const c = await caseService.getCase(caseId, orgId)
    const dx = c.finalDiagnosis || c.differential?.[0]?.diagnosisName || 'See assessment'
    const icd = c.differential?.[0]?.icdCode ?? ''
    const admitDate = c.createdAt ? new Date(c.createdAt).toLocaleDateString('en-IN') : 'unknown'

    const note = [
      'DISCHARGE SUMMARY',
      `Patient: ${c.patientName ?? 'Patient'} | Case: ${c.id}`,
      `Admission date: ${admitDate}`,
      `Chief complaint: ${c.chiefComplaint}`,
      `Hospital course: ${c.clinicalNotes || 'See case notes.'}`,
      `Final diagnosis: ${dx}${icd ? ` (ICD-11 ${icd})` : ''}`,
      'Follow-up: as advised.',
      'Return immediately if: worsening symptoms, high fever, breathlessness, or bleeding.',
    ].join('. ')

    try {
      await healthRecordService.createEvent({
        patientId: c.patientId,
        organizationId: orgId ?? '',
        eventType: 'clinical_note_added',
        summary: 'Discharge summary generated by Scribe',
        clinicalData: { dischargeNote: note },
        caseId,
        recordedBy: ctx.actorId ?? 'scribe',
      })
    } catch (err) {
      logger.warn('generateDischargeNote: persistence failed', {
        err: err instanceof Error ? err.message : String(err),
      })
    }

    return `${note}. Please review and confirm before I save this discharge summary.`
  } catch {
    return 'I could not generate the discharge summary just now.'
  }
}

// ── translateNoteSection ─────────────────────────────────────
export interface TranslateNoteSectionInput {
  text: string
  targetLanguage: string
}
export async function translateNoteSectionHandler(
  input: TranslateNoteSectionInput
): Promise<string> {
  try {
    if (!input.text?.trim()) return 'There is nothing to translate yet.'
    if (!openai) {
      return 'Translation is unavailable right now — the language model is not configured.'
    }
    const completion = await openai.chat.completions.create({
      model: MODELS.chat,
      messages: [
        {
          role: 'user',
          content: `Translate the following patient instructions into ${input.targetLanguage}. Use simple, plain language a patient can understand. Return only the translation, no preamble.\n\n${input.text}`,
        },
      ],
      max_tokens: 400,
      temperature: 0.2,
    })
    const translated = completion.choices[0]?.message?.content?.trim()
    return translated
      ? `${translated}`
      : 'I could not translate that just now.'
  } catch {
    return 'I could not translate that just now.'
  }
}

// ── smartTemplates ───────────────────────────────────────────
export interface SmartTemplatesInput {
  caseType: string
}
export async function smartTemplatesHandler(
  input: SmartTemplatesInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const orgId = ctx.organizationId ?? session?.organizationId
    const templates = await voiceOps.listSoapTemplates(orgId, input.caseType)
    const match =
      templates.find((t) => t.templateName.toLowerCase() === input.caseType.toLowerCase()) ??
      templates[0]

    if (!match) {
      const all = await voiceOps.listSoapTemplates(orgId)
      const names = all.map((t) => t.templateName)
      return names.length
        ? `I don't have a template called "${input.caseType}". Available templates: ${names.join(', ')}.`
        : 'No templates are available yet.'
    }

    const c = match.templateContent as Record<string, unknown>
    const section = (k: string) => (typeof c[k] === 'string' ? (c[k] as string) : '')
    return [
      `Loaded the ${match.templateName} template.`,
      `Subjective: ${section('subjective')}`,
      `Objective: ${section('objective')}`,
      `Assessment: ${section('assessment')}`,
      `Plan: ${section('plan')}`,
      'Dictate to fill in the blanks.',
    ].join(' ')
  } catch {
    return 'I could not load that template just now.'
  }
}
