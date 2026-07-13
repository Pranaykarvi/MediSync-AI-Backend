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
      return { result: booked }
    }

    case 'rescheduleAppointment': {
      const sessionId = String(args.sessionId ?? '')
      const updated = await telemedicineService.updateSession(
        sessionId,
        { scheduledAt: String(args.scheduledAt ?? new Date().toISOString()) },
        ctx.actorId ?? 'voice-appointment'
      )
      return { result: updated }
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

      const ADVISORY = 'This assessment is advisory only — the clinical decision remains yours as the treating physician.'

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

    default:
      throw new Error(`Unhandled tool: ${tool}`)
  }
}
