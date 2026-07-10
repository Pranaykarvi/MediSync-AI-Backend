import * as caseService from '../services/caseService'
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

    default:
      throw new Error(`Unhandled tool: ${tool}`)
  }
}
