import * as caseService from '../services/caseService'
import * as auditService from '../services/auditService'
import { openai, MODELS } from '../config/openai'
import * as telemedicineService from '../services/telemedicineService'
import { sendSMS } from '../services/notificationService'
import { searchPatientVault } from '../services/vaultService'
import { repository } from '../db/repository'
import type { Patient } from '../types/patient'
import { assertToolAccess } from './tools'
import type { SessionContext, VoicePersonaId, VoiceToolName, VoiceSessionRecord } from './types'
import { cancelAppointmentHandler, type CancelAppointmentInput } from './handlers/cancelAppointment'
import {
  sendConfirmationSMSHandler,
  type ConfirmationMessageType,
  type SendConfirmationSMSInput,
} from './handlers/sendConfirmationSMS'
import { getDifferentialHandler } from './handlers/getDifferential'
import { getLabResultsHandler } from './handlers/getLabResults'
import { getActiveAlertsHandler } from './handlers/getActiveAlerts'
import { lookupPatientByNameHandler } from './handlers/lookupPatientByName'
import { getEvidenceSummaryHandler } from './handlers/getEvidenceSummary'
import { triggerPipelineReanalysisHandler } from './handlers/triggerPipelineReanalysis'
import { getAgentConsensusDetailHandler } from './handlers/getAgentConsensusDetail'
import { updateReceptionQueueHandler } from './handlers/updateReceptionQueue'
import { listActiveAlertsForCase } from './handlers/shared'
import * as aarogyaTools from './handlers/aarogyaTools'
import * as doctorLineTools from './handlers/doctorLineTools'
import * as setuTools from './handlers/setuTools'
import * as scribeTools from './handlers/scribeTools'
import type { ClinicalScoreType } from './clinical/clinicalScores'
import { logger } from '../lib/logger'

const asStr = (v: unknown): string | undefined => (v == null ? undefined : String(v))
const asStrArr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])
const asNum = (v: unknown): number | undefined => (v == null ? undefined : Number(v))
const asBool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined)
const asObj = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined

const IST = 'Asia/Kolkata'

/**
 * Best-effort automatic SMS after a successful booking / reschedule. The
 * runtime dispatches tools sequentially, so the confirmation is chained here
 * instead of relying on the model to make a second tool call.
 */
async function sendAppointmentActionSMS(
  messageType: ConfirmationMessageType,
  booked: { patientId: string; doctorName: string; scheduledAt: string },
  ctx: SessionContext
): Promise<string | null> {
  if (!booked.patientId || !ctx.organizationId) return null
  const when = new Date(booked.scheduledAt)
  const input: SendConfirmationSMSInput = {
    patientId: booked.patientId,
    messageType,
    appointmentDetails: {
      doctorName: booked.doctorName || 'your doctor',
      specialty: 'MediSync clinic',
      date: when.toLocaleDateString('en-IN', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: IST,
      }),
      time: when.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: IST,
      }),
    },
  }
  try {
    return await sendConfirmationSMSHandler(input, ctx)
  } catch (err) {
    logger.warn('Automatic appointment SMS failed', {
      messageType,
      error: err instanceof Error ? err.message : String(err),
    })
    return null
  }
}

function isPatient(value: unknown): value is Patient {
  return typeof value === 'object' && value !== null && 'id' in value
}

export async function executeVoiceTool(
  persona: VoicePersonaId,
  tool: VoiceToolName,
  args: Record<string, unknown>,
  ctx: SessionContext,
  session: VoiceSessionRecord
): Promise<{ result: unknown; sessionPatch?: Partial<VoiceSessionRecord> }> {
  assertToolAccess(persona, tool)

  switch (tool) {
    case 'submitSymptomIntake': {
      const intake = {
        symptoms: args.symptoms ?? args.chiefComplaint ?? '',
        duration: args.duration ?? '',
        medications: args.medications ?? [],
        allergies: args.allergies ?? [],
        notes: args.notes ?? '',
        collectedAt: new Date().toISOString(),
      }
      return {
        result: intake,
        sessionPatch: { structuredIntake: intake },
      }
    }

    case 'createDraftCase': {
      const intake = session.structuredIntake ?? {}
      const chiefComplaint =
        String(args.chiefComplaint ?? intake.symptoms ?? session.transcript.find((t) => t.speaker === 'user')?.text ?? 'Voice intake')
      const clinicalNotes = session.transcript
        .map((e) => `${e.speaker}: ${e.text}`)
        .join('\n')

      const created = await caseService.createCase(
        {
          patientId: ctx.patientId ?? session.patientId ?? 'PAT-UNKNOWN',
          chiefComplaint: chiefComplaint.slice(0, 500),
          clinicalNotes,
          language: ctx.language,
          department: 'General Medicine',
          triageLevel: 'yellow',
        },
        ctx.actorId ?? 'voice-intake'
      )

      void caseService.triggerPipeline(created.id, ctx.actorId ?? 'voice-intake')

      return {
        result: { caseId: created.id },
        sessionPatch: { caseId: created.id, status: 'completed', endedAt: new Date().toISOString() },
      }
    }

    case 'appendClinicalNoteDraft': {
      const content = String(args.content ?? args.text ?? '')
      const draft = `${session.draftNotes ?? ''}\n${content}`.trim()
      return {
        result: { draftLength: draft.length },
        sessionPatch: { draftNotes: draft },
      }
    }

    case 'triggerPipeline': {
      const caseId = ctx.caseId ?? session.caseId
      if (!caseId) throw new Error('No case linked to session')
      const job = await caseService.triggerPipeline(caseId, ctx.actorId ?? 'voice-dictation')
      return { result: job }
    }

    case 'queryPatientHistory': {
      const patientId = String(args.patientId ?? ctx.patientId ?? session.patientId ?? '')
      const patientRaw = patientId
        ? await repository.getPatientById(patientId, ctx.organizationId ?? session.organizationId)
        : null
      const patient = isPatient(patientRaw) ? patientRaw : null
      return {
        result: {
          chronicConditions: patient?.chronicConditions ?? [],
          allergies: patient?.allergies ?? [],
          age: patient?.age,
          gender: patient?.gender,
        },
      }
    }

    case 'checkAvailability': {
      const sessions = await telemedicineService.listSessions()
      const available = sessions.filter((s) => s.status === 'scheduled').slice(0, 5)
      return { result: { slots: available.map((s) => s.scheduledAt) } }
    }

    case 'bookAppointment': {
      const booked = await telemedicineService.createSession(
        {
          patientId: String(args.patientId ?? session.patientId ?? ''),
          patientName: String(args.patientName ?? 'Patient'),
          doctorId: String(args.doctorId ?? 'DOC-001'),
          doctorName: String(args.doctorName ?? 'On-call physician'),
          scheduledAt: String(args.scheduledAt ?? new Date(Date.now() + 86400000).toISOString()),
          status: 'scheduled',
        },
        ctx.actorId ?? 'voice-appointment'
      )
      const smsNote = await sendAppointmentActionSMS(
        'booking',
        { patientId: booked.patientId, doctorName: booked.doctorName, scheduledAt: booked.scheduledAt },
        ctx
      )
      return { result: { ...booked, smsConfirmation: smsNote ?? 'not sent' } }
    }

    case 'rescheduleAppointment': {
      const sessionId = String(args.sessionId ?? '')
      const updated = await telemedicineService.updateSession(
        sessionId,
        { scheduledAt: String(args.scheduledAt ?? new Date().toISOString()) },
        ctx.actorId ?? 'voice-appointment',
        ctx.organizationId ?? session.organizationId
      )
      const rescheduleSmsNote = await sendAppointmentActionSMS(
        'reschedule',
        { patientId: updated.patientId, doctorName: updated.doctorName, scheduledAt: updated.scheduledAt },
        ctx
      )
      return { result: { ...updated, smsConfirmation: rescheduleSmsNote ?? 'not sent' } }
    }

    case 'sendConfirmation': {
      const phone = String(args.phone ?? '')
      const message = String(args.message ?? 'Your MediSync appointment is confirmed.')
      if (phone) await sendSMS(phone, message)
      return { result: { sent: Boolean(phone) } }
    }

    case 'searchPatientVault': {
      const patientId = String(args.patientId ?? ctx.patientId ?? session.patientId ?? '')
      const organizationId = String(args.organizationId ?? ctx.organizationId ?? session.organizationId ?? '')
      const query = String(args.query ?? '')
      if (!patientId || !organizationId || !query) {
        throw new Error('searchPatientVault requires patientId, organizationId, and query')
      }
      const chunks = await searchPatientVault({
        organizationId,
        patientId,
        query,
        callerOrganizationId: organizationId,
        topK: Number(args.topK ?? 5),
      })
      return { result: { chunks } }
    }

    case 'getAssignedPatientSummary': {
      const patientId = String(args.patientId ?? ctx.patientId ?? session.patientId ?? '')
      const doctorId = ctx.actorId
      const orgId = ctx.organizationId ?? session.organizationId

      if (!patientId) throw new Error('patientId is required')
      if (!doctorId) throw new Error('No authenticated identity — cannot verify assignment')

      // Find the active case for this patient assigned to this doctor
      const allCases = await repository.listCases({ organizationId: orgId, status: 'active', doctorId })
      const caseRaw = allCases.find(c => {
        const row = c as Record<string, unknown>
        return String(row.patientId ?? '') === patientId
      }) as Record<string, unknown> | undefined

      if (!caseRaw) {
        await auditService.log({
          actorId: doctorId,
          actionType: 'doctor_line_unauthorized_access',
          entityType: 'patient',
          entityId: patientId,
          description: 'Doctor attempted to access unassigned patient via doctor_line',
          metadata: { patientId, doctorId, sessionId: session.id, organizationId: orgId },
        })
        throw new Error('Access denied: no active case for this patient is assigned to you')
      }

      const vitals = (caseRaw.vitals as Array<Record<string, unknown>> ?? [])
      const latestVital = vitals.length > 0 ? vitals[vitals.length - 1] : null
      const differential = (caseRaw.differential as Array<Record<string, unknown>> ?? [])
      const labResults = (caseRaw.labResults as Array<Record<string, unknown>> ?? [])
      const abnormalLabs = labResults.filter(l => String(l.status ?? '') !== 'normal')

      return {
        result: {
          caseId: caseRaw.id,
          patientId,
          chiefComplaint: caseRaw.chiefComplaint,
          triageLevel: caseRaw.triageLevel,
          riskScores: caseRaw.riskScores ?? null,
          pipelineStatus: caseRaw.pipelineStatus,
          topDifferential: differential.slice(0, 3).map(d => ({
            rank: d.rank,
            diagnosis: d.diagnosisName,
            icdCode: d.icdCode,
            confidence: d.confidence,
            doctorDecision: d.doctorDecision,
          })),
          latestVitals: latestVital ? {
            bpSystolic: latestVital.bpSystolic,
            bpDiastolic: latestVital.bpDiastolic,
            heartRate: latestVital.heartRate,
            temperatureCelsius: latestVital.temperatureCelsius,
            spo2: latestVital.spo2,
            recordedAt: latestVital.recordedAt,
          } : null,
          abnormalLabs: abnormalLabs.slice(0, 5).map(l => ({
            name: l.name, value: l.value, unit: l.unit, status: l.status,
          })),
          activeMedications: (caseRaw.medications as unknown[] ?? []).slice(0, 10),
          activeAlerts: orgId
            ? (await listActiveAlertsForCase(String(caseRaw.id), orgId)).slice(0, 5).map((a) => ({
                severity: a.severity,
                message: a.message,
                triggeredBy: a.triggeredBy,
                triggeredAt: a.triggeredAt,
              }))
            : [],
          updatedAt: caseRaw.updatedAt,
        },
      }
    }

    case 'consultOnTreatment': {
      const patientId = String(args.patientId ?? ctx.patientId ?? session.patientId ?? '')
      const proposedTreatment = String(args.treatment ?? args.proposedTreatment ?? '')
      const doctorId = ctx.actorId
      const orgId = ctx.organizationId ?? session.organizationId

      if (!patientId) throw new Error('patientId is required')
      if (!proposedTreatment) throw new Error('treatment is required')
      if (!doctorId) throw new Error('No authenticated identity — cannot verify assignment')

      // Assignment check — same gate as getAssignedPatientSummary
      const allCases2 = await repository.listCases({ organizationId: orgId, status: 'active', doctorId })
      const caseRaw2 = allCases2.find(c => {
        const row = c as Record<string, unknown>
        return String(row.patientId ?? '') === patientId
      }) as Record<string, unknown> | undefined

      if (!caseRaw2) {
        await auditService.log({
          actorId: doctorId,
          actionType: 'doctor_line_unauthorized_access',
          entityType: 'patient',
          entityId: patientId,
          description: 'Doctor attempted consultOnTreatment for unassigned patient',
          metadata: { patientId, doctorId, proposedTreatment: '[REDACTED]', sessionId: session.id },
        })
        throw new Error('Access denied: no active case for this patient is assigned to you')
      }

      const patient = patientId
        ? await repository.getPatientById(patientId, orgId)
        : null
      const patientRow = (patient ?? {}) as Record<string, unknown>
      const allergies = (patientRow.allergies as string[] ?? [])
      const chronicConditions = (patientRow.chronicConditions as string[] ?? [])

      const differential2 = (caseRaw2.differential as Array<Record<string, unknown>> ?? [])
        .slice(0, 3).map(d => `${String(d.diagnosisName ?? '')} (${Math.round(Number(d.confidence ?? 0) * 100)}% confidence)`).join(', ')
      const currentMeds = (caseRaw2.medications as Array<Record<string, unknown>> ?? [])
        .map(m => String(m.name ?? m.brandName ?? '')).filter(Boolean).join(', ')
      const chiefComplaint = String(caseRaw2.chiefComplaint ?? '')

      const ADVISORY =
        'This is advisory information to support your clinical judgment. The treatment decision rests entirely with you.'

      if (!openai) {
        return {
          result: {
            assessment: `Treatment evaluation for "${proposedTreatment}" requested. OpenAI is not configured — clinical reasoning unavailable. ${ADVISORY}`,
            prosAndCons: { pros: [], cons: [] },
            drugInteractionFlag: false,
            allergyFlag: false,
            advisory: ADVISORY,
          },
        }
      }

      const prompt = `You are a clinical decision support system. A doctor is treating a patient and proposes: "${proposedTreatment}"

Patient context:
- Chief complaint: ${chiefComplaint || 'Not specified'}
- Top differential diagnoses: ${differential2 || 'Pipeline not complete'}
- Current medications: ${currentMeds || 'None listed'}
- Known allergies: ${allergies.join(', ') || 'None'}
- Chronic conditions: ${chronicConditions.join(', ') || 'None'}

Provide a structured JSON analysis:
{
  "pros": ["up to 3 supporting reasons"],
  "cons": ["up to 3 concerns or contraindications"],
  "drugInteractionFlag": true/false,
  "allergyFlag": true/false,
  "summary": "one sentence clinical summary"
}
Respond with JSON only. Be concise and factual. Flag any allergy or interaction risks explicitly.`

      const completion = await openai.chat.completions.create({
        model: MODELS.chat,
        messages: [{ role: 'user', content: prompt }],
        response_format: { type: 'json_object' },
        max_tokens: 400,
        temperature: 0.1,
      })

      let analysis: Record<string, unknown> = {}
      try {
        analysis = JSON.parse(completion.choices[0]?.message?.content ?? '{}') as Record<string, unknown>
      } catch {
        analysis = { summary: 'Unable to parse analysis.' }
      }

      return {
        result: {
          ...analysis,
          advisory: ADVISORY,
        },
      }
    }

    case 'getMyPatientsSummary': {
      const doctorId2 = ctx.actorId
      const orgId2 = ctx.organizationId ?? session.organizationId

      if (!doctorId2) throw new Error('No authenticated identity')

      const cases = await repository.listCases({ organizationId: orgId2, status: 'active', doctorId: doctorId2 })

      const TRIAGE_RANK: Record<string, number> = { red: 4, orange: 3, yellow: 2, green: 1 }
      const sorted = (cases as Array<Record<string, unknown>>)
        .sort((a, b) => (TRIAGE_RANK[String(b.triageLevel ?? '')] ?? 0) - (TRIAGE_RANK[String(a.triageLevel ?? '')] ?? 0))

      const summaries = sorted.slice(0, 10).map(c => {
        const differential3 = (c.differential as Array<Record<string, unknown>> ?? [])
        const topDx = differential3[0]
        const riskScores = c.riskScores as Record<string, number> | null
        return {
          caseId: c.id,
          patientName: c.patientName,
          triageLevel: c.triageLevel,
          chiefComplaint: c.chiefComplaint,
          topDiagnosis: topDx ? `${String(topDx.diagnosisName ?? '')} (${Math.round(Number(topDx.confidence ?? 0) * 100)}%)` : null,
          deteriorationRisk: riskScores?.deterioration24h ?? null,
          pipelineStatus: c.pipelineStatus,
          updatedAt: c.updatedAt,
        }
      })

      return {
        result: {
          totalActiveCases: cases.length,
          cases: summaries,
        },
      }
    }

    case 'findAvailableSpecialist': {
      const condition = String(args.condition ?? args.symptom ?? '')
      const orgId3 = ctx.organizationId ?? session.organizationId

      if (!condition) throw new Error('condition or symptom is required')

      const allMembers = await repository.listOrganizationMembers(orgId3 ?? '')
      const doctors = (allMembers as Array<Record<string, unknown>>)
        .filter(m => String(m.role ?? '') === 'doctor' && String(m.status ?? '') === 'active')

      // Match by specialization — case-insensitive substring
      const conditionLower = condition.toLowerCase()
      const matched = doctors.filter(d => {
        const spec = String(d.specialization ?? '').toLowerCase()
        return spec && (spec.includes(conditionLower) || conditionLower.includes(spec))
      })

      // If no specialization match, return all active doctors as fallback
      const candidates = matched.length > 0 ? matched : doctors.slice(0, 5)

      // Cross-reference with telemedicine availability
      const availableSessions = await telemedicineService.listSessions()
      const scheduledDoctorIds = new Set(
        availableSessions.filter(s => s.status === 'scheduled').map(s => s.doctorId).filter(Boolean)
      )

      const results = candidates.slice(0, 5).map(d => ({
        memberId: d.id,
        name: d.name,
        specialization: d.specialization ?? 'General',
        hasAvailableSlots: scheduledDoctorIds.has(String(d.id ?? '')),
      }))

      return {
        result: {
          condition,
          specialists: results,
          totalFound: candidates.length,
          note: matched.length === 0 ? 'No specialization match — showing general doctors' : undefined,
        },
      }
    }

    case 'cancelAppointment': {
      const input: CancelAppointmentInput = {
        appointmentId: String(args.appointmentId ?? args.sessionId ?? ''),
        reason: String(args.reason ?? 'No reason given'),
        patientConfirmed: args.patientConfirmed === true,
      }
      const spoken = await cancelAppointmentHandler(input, ctx)
      return { result: spoken }
    }

    case 'sendConfirmationSMS': {
      const details = (args.appointmentDetails ?? {}) as Record<string, unknown>
      const messageType = String(args.messageType ?? 'booking')
      const input: SendConfirmationSMSInput = {
        patientId: String(args.patientId ?? ctx.patientId ?? session.patientId ?? ''),
        messageType: (['booking', 'reschedule', 'cancellation', 'reminder'].includes(messageType)
          ? messageType
          : 'booking') as ConfirmationMessageType,
        appointmentDetails: {
          doctorName: String(details.doctorName ?? 'your doctor'),
          specialty: String(details.specialty ?? 'MediSync clinic'),
          date: String(details.date ?? ''),
          time: String(details.time ?? ''),
          location: details.location ? String(details.location) : undefined,
        },
      }
      const spoken = await sendConfirmationSMSHandler(input, ctx)
      return { result: spoken }
    }

    case 'getDifferential': {
      const spoken = await getDifferentialHandler(
        {
          caseId: String(args.caseId ?? ctx.caseId ?? session.caseId ?? ''),
          topN: args.topN != null ? Number(args.topN) : undefined,
        },
        ctx
      )
      return { result: spoken }
    }

    case 'getLabResults': {
      const spoken = await getLabResultsHandler(
        {
          caseId: String(args.caseId ?? ctx.caseId ?? session.caseId ?? ''),
          panel: args.panel ? String(args.panel) : undefined,
        },
        ctx
      )
      return { result: spoken }
    }

    case 'getActiveAlerts': {
      const spoken = await getActiveAlertsHandler(
        { caseId: String(args.caseId ?? ctx.caseId ?? session.caseId ?? '') },
        ctx
      )
      return { result: spoken }
    }

    case 'lookupPatientByName': {
      const spoken = await lookupPatientByNameHandler(
        {
          name: String(args.name ?? ''),
          dateOfBirth: args.dateOfBirth ? String(args.dateOfBirth) : undefined,
          abhaId: args.abhaId ? String(args.abhaId) : undefined,
        },
        ctx
      )
      return { result: spoken }
    }

    case 'getEvidenceSummary': {
      const spoken = await getEvidenceSummaryHandler(
        {
          caseId: String(args.caseId ?? ctx.caseId ?? session.caseId ?? ''),
          diagnosisName: args.diagnosisName ? String(args.diagnosisName) : undefined,
          topic: args.topic ? String(args.topic) : undefined,
        },
        ctx
      )
      return { result: spoken }
    }

    case 'triggerPipelineReanalysis': {
      const spoken = await triggerPipelineReanalysisHandler(
        {
          caseId: String(args.caseId ?? ctx.caseId ?? session.caseId ?? ''),
          reason: args.reason ? String(args.reason) : undefined,
        },
        ctx
      )
      return { result: spoken }
    }

    case 'getAgentConsensusDetail': {
      const spoken = await getAgentConsensusDetailHandler(
        {
          caseId: String(args.caseId ?? ctx.caseId ?? session.caseId ?? ''),
          focusDiagnosis: args.focusDiagnosis ? String(args.focusDiagnosis) : undefined,
        },
        ctx
      )
      return { result: spoken }
    }

    case 'updateReceptionQueue': {
      const spoken = await updateReceptionQueueHandler(
        {
          patientId: args.patientId ? String(args.patientId) : undefined,
          patientName: args.patientName ? String(args.patientName) : undefined,
          chiefComplaint: args.chiefComplaint ? String(args.chiefComplaint) : undefined,
          urgencyLevel: ['routine', 'urgent', 'critical'].includes(String(args.urgencyLevel))
            ? (String(args.urgencyLevel) as 'routine' | 'urgent' | 'critical')
            : undefined,
          urgencyReason: args.urgencyReason ? String(args.urgencyReason) : undefined,
          symptoms: Array.isArray(args.symptoms) ? args.symptoms.map(String) : undefined,
          medications: Array.isArray(args.medications) ? args.medications.map(String) : undefined,
        },
        ctx
      )
      return { result: spoken }
    }

    // ── Aarogya (patient_intake) upgrade ──
    case 'lookupReturningPatient':
      return {
        result: await aarogyaTools.lookupReturningPatientHandler(
          { name: asStr(args.name), abhaId: asStr(args.abhaId), patientId: asStr(args.patientId) },
          ctx,
          session
        ),
      }
    case 'symptomDeepDive':
      return {
        result: await aarogyaTools.symptomDeepDiveHandler({ symptom: String(args.symptom ?? '') }),
      }
    case 'calculateSymptomRiskScore':
      return {
        result: await aarogyaTools.calculateSymptomRiskScoreHandler(
          { symptoms: asStrArr(args.symptoms), durationDays: asNum(args.durationDays), painSeverity: asNum(args.painSeverity) },
          ctx,
          session
        ),
      }
    case 'captureVitalsFromPatient':
      return {
        result: await aarogyaTools.captureVitalsFromPatientHandler(
          {
            patientId: asStr(args.patientId),
            bloodPressure: asStr(args.bloodPressure),
            temperature: asStr(args.temperature),
            spo2: asStr(args.spo2),
            pulse: asStr(args.pulse),
          },
          ctx,
          session
        ),
      }
    case 'detectLanguageAndSwitch':
      return {
        result: await aarogyaTools.detectLanguageAndSwitchHandler(
          { detectedLanguage: String(args.detectedLanguage ?? '') },
          ctx,
          session
        ),
      }
    case 'scheduleFollowUp':
      return {
        result: await aarogyaTools.scheduleFollowUpHandler(
          { days: Number(args.days ?? 0), reason: asStr(args.reason), patientId: asStr(args.patientId) },
          ctx,
          session
        ),
      }
    case 'collectInsuranceDetails':
      return {
        result: await aarogyaTools.collectInsuranceDetailsHandler(
          {
            patientId: asStr(args.patientId),
            schemeName: asStr(args.schemeName),
            policyNumber: asStr(args.policyNumber),
            abhaId: asStr(args.abhaId),
          },
          ctx,
          session
        ),
      }
    case 'sendIntakeSummaryToDoctor':
      return { result: await aarogyaTools.sendIntakeSummaryToDoctorHandler({}, ctx, session) }

    // ── Doctor Line upgrade ──
    case 'compareDifferentialWithGuidelines':
      return {
        result: await doctorLineTools.compareDifferentialWithGuidelinesHandler(
          { diagnosisName: String(args.diagnosisName ?? ''), caseId: asStr(args.caseId) },
          ctx,
          session
        ),
      }
    case 'calculateClinicalScores':
      return {
        result: await doctorLineTools.calculateClinicalScoresHandler(
          { scoreType: String(args.scoreType ?? '') as ClinicalScoreType, caseId: asStr(args.caseId), data: asObj(args.data) },
          ctx,
          session
        ),
      }
    case 'checkDrugInteractions':
      return {
        result: await doctorLineTools.checkDrugInteractionsHandler(
          { drugs: asStrArr(args.drugs), includeCurrentMeds: asBool(args.includeCurrentMeds), caseId: asStr(args.caseId) },
          ctx,
          session
        ),
      }
    case 'orderLabsVoice':
      return {
        result: await doctorLineTools.orderLabsVoiceHandler(
          {
            tests: asStrArr(args.tests),
            priority: ['stat', 'urgent', 'routine'].includes(String(args.priority))
              ? (String(args.priority) as 'stat' | 'urgent' | 'routine')
              : undefined,
            caseId: asStr(args.caseId),
          },
          ctx,
          session
        ),
      }
    case 'generateReferralNote':
      return {
        result: await doctorLineTools.generateReferralNoteHandler(
          { specialistType: String(args.specialistType ?? ''), reason: String(args.reason ?? ''), caseId: asStr(args.caseId) },
          ctx,
          session
        ),
      }
    case 'getComparativeCases':
      return {
        result: await doctorLineTools.getComparativeCasesHandler(
          { diagnosisName: String(args.diagnosisName ?? '') },
          ctx,
          session
        ),
      }
    case 'setFollowUpReminder':
      return {
        result: await doctorLineTools.setFollowUpReminderHandler(
          { days: Number(args.days ?? 0), note: asStr(args.note), caseId: asStr(args.caseId) },
          ctx,
          session
        ),
      }
    case 'escalateToICU':
      return {
        result: await doctorLineTools.escalateToICUHandler(
          { reason: String(args.reason ?? ''), caseId: asStr(args.caseId) },
          ctx,
          session
        ),
      }
    case 'getPeerConsultation':
      return {
        result: await doctorLineTools.getPeerConsultationHandler(
          { specialty: String(args.specialty ?? ''), question: String(args.question ?? '') },
          ctx,
          session
        ),
      }
    case 'summarizePreviousAdmissions':
      return {
        result: await doctorLineTools.summarizePreviousAdmissionsHandler(
          { patientId: asStr(args.patientId) },
          ctx,
          session
        ),
      }

    // ── Setu (appointment_taker) upgrade ──
    case 'intelligentSpecialtyRouting':
      return {
        result: await setuTools.intelligentSpecialtyRoutingHandler(
          { symptoms: String(args.symptoms ?? '') },
          ctx,
          session
        ),
      }
    case 'checkWaitlistAndNotify':
      return {
        result: await setuTools.checkWaitlistAndNotifyHandler(
          {
            specialty: String(args.specialty ?? ''),
            patientId: asStr(args.patientId),
            patientName: asStr(args.patientName),
            patientPhone: asStr(args.patientPhone),
            urgency: asStr(args.urgency),
          },
          ctx,
          session
        ),
      }
    case 'sendAppointmentReminders':
      return {
        result: await setuTools.sendAppointmentRemindersHandler(
          { appointmentId: String(args.appointmentId ?? '') },
          ctx,
          session
        ),
      }
    case 'collectPreAppointmentInfo':
      return {
        result: await setuTools.collectPreAppointmentInfoHandler(
          {
            appointmentId: asStr(args.appointmentId),
            reasonForVisit: asStr(args.reasonForVisit),
            durationOfSymptoms: asStr(args.durationOfSymptoms),
            visitType: asStr(args.visitType),
            specialNeeds: asStr(args.specialNeeds),
          },
          ctx,
          session
        ),
      }
    case 'manageFamilyBookings':
      return {
        result: await setuTools.manageFamilyBookingsHandler(
          { primaryPatientId: asStr(args.primaryPatientId), familyMembers: asStrArr(args.familyMembers), specialty: asStr(args.specialty) },
          ctx,
          session
        ),
      }
    case 'handleEmergencyReferral':
      return {
        result: await setuTools.handleEmergencyReferralHandler(
          {
            patientId: asStr(args.patientId),
            patientName: asStr(args.patientName),
            specialty: String(args.specialty ?? ''),
            reason: String(args.reason ?? ''),
          },
          ctx,
          session
        ),
      }
    case 'patientFeedbackCollection':
      return {
        result: await setuTools.patientFeedbackCollectionHandler(
          {
            appointmentId: asStr(args.appointmentId),
            rating: asNum(args.rating),
            wouldRecommend: asBool(args.wouldRecommend),
            feedbackText: asStr(args.feedbackText),
          },
          ctx,
          session
        ),
      }
    case 'insuranceAndSchemeVerification':
      return {
        result: await setuTools.insuranceAndSchemeVerificationHandler(
          { patientId: asStr(args.patientId), specialty: asStr(args.specialty) },
          ctx,
          session
        ),
      }

    // ── MediSync Scribe (doctor_dictation) upgrade ──
    case 'generateDifferentialFromSOAP':
      return {
        result: await scribeTools.generateDifferentialFromSOAPHandler(
          { soapContent: asStr(args.soapContent), caseId: asStr(args.caseId) },
          ctx,
          session
        ),
      }
    case 'autoPopulateFromPatientRecord':
      return {
        result: await scribeTools.autoPopulateFromPatientRecordHandler(
          {
            patientId: asStr(args.patientId),
            section: String(args.section ?? 'past_medical_history') as
              | 'past_medical_history'
              | 'allergies'
              | 'family_history'
              | 'social_history'
              | 'medications',
          },
          ctx,
          session
        ),
      }
    case 'drugDoseNormalization':
      return {
        result: await scribeTools.drugDoseNormalizationHandler({ drugMention: String(args.drugMention ?? '') }),
      }
    case 'generatePrescriptionFromSOAP':
      return {
        result: await scribeTools.generatePrescriptionFromSOAPHandler(
          { soapContent: asStr(args.soapContent), caseId: asStr(args.caseId) },
          ctx,
          session
        ),
      }
    case 'icdCodeSuggestion':
      return {
        result: await scribeTools.icdCodeSuggestionHandler({ assessmentText: String(args.assessmentText ?? '') }),
      }
    case 'labResultDocumentation':
      return {
        result: await scribeTools.labResultDocumentationHandler(
          { labResults: String(args.labResults ?? ''), caseId: asStr(args.caseId) },
          ctx,
          session
        ),
      }
    case 'vitalSignsDocumentation':
      return {
        result: await scribeTools.vitalSignsDocumentationHandler(
          { vitalsText: String(args.vitalsText ?? ''), caseId: asStr(args.caseId) },
          ctx,
          session
        ),
      }
    case 'generateDischargeNote':
      return {
        result: await scribeTools.generateDischargeNoteHandler({ caseId: asStr(args.caseId) }, ctx, session),
      }
    case 'translateNoteSection':
      return {
        result: await scribeTools.translateNoteSectionHandler({
          text: String(args.text ?? ''),
          targetLanguage: String(args.targetLanguage ?? 'Hindi'),
        }),
      }
    case 'smartTemplates':
      return {
        result: await scribeTools.smartTemplatesHandler({ caseType: String(args.caseType ?? '') }, ctx, session),
      }

    default:
      throw new Error(`Unhandled tool: ${tool}`)
  }
}
