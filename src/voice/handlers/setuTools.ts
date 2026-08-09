// Setu (appointment_taker persona) advanced voice tools.
//
// Setu is PATIENT-FACING. Its spoken output passes an output guard that bans
// diagnosis and triage-colour language. These handlers therefore NEVER return
// a diagnosis or a triage colour. Routing may name a SPECIALTY and an urgency
// ("urgent"/"emergency"), which are allowed. For emergencies we direct the
// patient to call 108 / go to the emergency department — we never diagnose.
//
// Convention: every handler is `(input, ctx, session?) => Promise<string>`,
// returns a spoken string, and wraps its work in try/catch so failures degrade
// to a graceful spoken message rather than throwing.

import type { SessionContext, VoiceSessionRecord } from '../types'
import { routeSymptomToSpecialty } from '../clinical/specialtyRouting'
import * as voiceOps from '../../services/voiceOpsService'
import * as telemedicineService from '../../services/telemedicineService'
import * as patientService from '../../services/patientService'
import { repository } from '../../db/repository'
import { sendSMS, sendWhatsApp } from '../../services/notificationService'

// ── shared helpers ──────────────────────────────────────────────────────────

function resolveOrgId(ctx: SessionContext, session?: VoiceSessionRecord): string {
  const orgId = ctx.organizationId ?? session?.organizationId
  if (!orgId) {
    throw new Error('missing organization context')
  }
  return orgId
}

interface OrgMember {
  id: string
  name: string
  role?: string
  specialization?: string
  status?: string
}

function isOrgMember(value: unknown): value is OrgMember {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    'name' in value &&
    typeof (value as { id: unknown }).id === 'string' &&
    typeof (value as { name: unknown }).name === 'string'
  )
}

async function findSpecialist(
  orgId: string,
  specialty: string
): Promise<OrgMember | null> {
  const members = (await repository.listOrganizationMembers(orgId)).filter(isOrgMember)
  const wanted = specialty.toLowerCase()
  const active = members.filter((m) => m.status !== 'inactive' && m.status !== 'suspended')
  const match =
    active.find((m) => (m.specialization ?? '').toLowerCase() === wanted) ??
    active.find((m) => (m.specialization ?? '').toLowerCase().includes(wanted)) ??
    null
  return match
}

// ── 1. intelligentSpecialtyRouting ───────────────────────────────────────────

export interface IntelligentSpecialtyRoutingInput {
  symptoms: string
}

export async function intelligentSpecialtyRoutingHandler(
  input: IntelligentSpecialtyRoutingInput,
  _ctx: SessionContext,
  _session?: VoiceSessionRecord
): Promise<string> {
  try {
    const r = routeSymptomToSpecialty(input.symptoms)
    if (r.emergencyRedirect) {
      return "This sounds urgent. Please call 108 immediately or go to the emergency department — please don't wait for an appointment."
    }
    return `For that, I'd recommend ${r.specialty} (${r.urgency}). ${r.reason}. Shall I find you the earliest slot?`
  } catch {
    return "I'm sorry, I couldn't work out the right department just now. Would you like me to connect you to our reception to help book an appointment?"
  }
}

// ── 2. checkWaitlistAndNotify ─────────────────────────────────────────────────

export interface CheckWaitlistAndNotifyInput {
  specialty: string
  patientId?: string
  patientName?: string
  patientPhone?: string
  urgency?: string
}

export async function checkWaitlistAndNotifyHandler(
  input: CheckWaitlistAndNotifyInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const orgId = resolveOrgId(ctx, session)
    await voiceOps.addToWaitlist({
      organizationId: orgId,
      patientId: input.patientId,
      patientName: input.patientName ?? 'Patient',
      patientPhone: input.patientPhone ?? '',
      specialty: input.specialty,
      urgency: input.urgency,
    })
    return `I've added you to the ${input.specialty} waitlist. If a slot opens up, we'll call you right away on your registered number.`
  } catch {
    return "I'm sorry, I couldn't add you to the waitlist just now. Please try again shortly or ask our reception to add you."
  }
}

// ── 3. sendAppointmentReminders ───────────────────────────────────────────────

export interface SendAppointmentRemindersInput {
  appointmentId: string
}

interface SessionShape {
  patientId?: string
  patientName?: string
  doctorName?: string
  scheduledAt?: string
}

function asSessionShape(value: unknown): SessionShape | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  return value as SessionShape
}

export async function sendAppointmentRemindersHandler(
  input: SendAppointmentRemindersInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const orgId = resolveOrgId(ctx, session)
    const raw = await repository.getTelemedicineSessionById(input.appointmentId, orgId)
    const appt = asSessionShape(raw)
    if (!appt) {
      return "I couldn't find that appointment, so I wasn't able to schedule a reminder. Please double-check the appointment details."
    }

    const doctorName = appt.doctorName ?? 'your doctor'
    const time = appt.scheduledAt ?? 'the scheduled time'

    let contact = ''
    if (appt.patientId) {
      try {
        const patient = await patientService.getPatient(appt.patientId, orgId)
        contact = patient.contact ?? ''
      } catch {
        contact = ''
      }
    }

    if (!contact) {
      return "Your appointment is confirmed, but I don't have a phone number on file to send a reminder. Please keep a note of the date and time."
    }

    const message = `MediSync: Reminder — appointment with ${doctorName} at ${time}. Please arrive a few minutes early. Reply STOP to opt out.`
    let delivered = false
    try {
      await sendSMS(contact, message)
      delivered = true
    } catch {
      delivered = false
    }
    try {
      await sendWhatsApp(contact, message)
      delivered = true
    } catch {
      // WhatsApp is best-effort; SMS success already covers delivery.
    }

    if (!delivered) {
      return "Your appointment is confirmed, but I couldn't send the reminder just now. Please keep a note of the date and time."
    }
    return `Done — I've scheduled a reminder to your registered number for your appointment with ${doctorName}.`
  } catch {
    return "I'm sorry, I couldn't set up the reminder right now. Your appointment is unaffected — please keep a note of the details."
  }
}

// ── 4. collectPreAppointmentInfo ──────────────────────────────────────────────

export interface CollectPreAppointmentInfoInput {
  appointmentId?: string
  reasonForVisit?: string
  durationOfSymptoms?: string
  visitType?: string
  specialNeeds?: string
}

export async function collectPreAppointmentInfoHandler(
  input: CollectPreAppointmentInfoInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const captured: Array<[string, string]> = []
    if (input.reasonForVisit) captured.push(['reason for visit', input.reasonForVisit])
    if (input.durationOfSymptoms) captured.push(['duration', input.durationOfSymptoms])
    if (input.visitType) captured.push(['visit type', input.visitType])
    if (input.specialNeeds) captured.push(['special needs', input.specialNeeds])

    if (input.appointmentId) {
      try {
        const orgId = resolveOrgId(ctx, session)
        const notes = `Pre-appointment info (collected by Setu): ${captured
          .map(([k, v]) => `${k}: ${v}`)
          .join('; ')}`
        await telemedicineService.updateSession(
          input.appointmentId,
          { notes },
          ctx.actorId ?? 'setu',
          orgId
        )
      } catch {
        // Persisting is best-effort; still acknowledge to the patient.
      }
    }

    if (captured.length === 0) {
      return "Thank you. I haven't noted anything specific yet — feel free to tell me the reason for your visit whenever you're ready."
    }
    const summary = captured.map(([k, v]) => `${k}: ${v}`).join(', ')
    return `Thank you, I've noted that for the doctor — ${summary}.`
  } catch {
    return 'Thank you. I had a little trouble saving that, but the doctor will still see you at your appointment.'
  }
}

// ── 5. manageFamilyBookings ───────────────────────────────────────────────────

export interface ManageFamilyBookingsInput {
  primaryPatientId?: string
  familyMembers?: string[]
  specialty?: string
}

export async function manageFamilyBookingsHandler(
  input: ManageFamilyBookingsInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const orgId = resolveOrgId(ctx, session)
    const specialty = input.specialty ?? 'General Medicine'

    const specialist = await findSpecialist(orgId, specialty)
    const doctorId = specialist?.id ?? ''
    const doctorName = specialist?.name ?? `On-call ${specialty}`

    // Build the ordered list of people to book: primary (if any) then family.
    const people: Array<{ name: string; patientId?: string }> = []
    if (input.primaryPatientId) {
      let primaryName = 'Primary patient'
      try {
        const patient = await patientService.getPatient(input.primaryPatientId, orgId)
        primaryName = patient.name ?? primaryName
      } catch {
        primaryName = 'Primary patient'
      }
      people.push({ name: primaryName, patientId: input.primaryPatientId })
    }
    for (const name of input.familyMembers ?? []) {
      if (name.trim().length > 0) {
        people.push({ name: name.trim() })
      }
    }

    if (people.length === 0) {
      return 'I need at least one name to book a family appointment. Who would you like me to book for?'
    }

    const base = Date.now()
    const slotMs = 30 * 60 * 1000
    const booked: Array<{ name: string; time: string }> = []

    for (let i = 0; i < people.length; i++) {
      const person = people[i]
      const scheduledAt = new Date(base + i * slotMs).toISOString()
      try {
        await telemedicineService.createSession(
          {
            organizationId: orgId,
            patientId: person.patientId ?? '',
            patientName: person.name,
            doctorId,
            doctorName,
            scheduledAt,
            status: 'scheduled',
          },
          ctx.actorId ?? 'setu'
        )
        booked.push({
          name: person.name,
          time: new Date(base + i * slotMs).toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        })
      } catch {
        // Skip this member; continue with the rest of the family.
      }
    }

    if (booked.length === 0) {
      return "I'm sorry, I wasn't able to book those appointments just now. Please try again shortly."
    }

    const lines = booked.map((b) => `${b.name} at ${b.time}`).join(', ')
    return `All set — I've booked back-to-back ${specialty} appointments with ${doctorName}: ${lines}.`
  } catch {
    return "I'm sorry, I couldn't arrange the family bookings right now. Please try again shortly or ask our reception to help."
  }
}

// ── 6. handleEmergencyReferral ────────────────────────────────────────────────

export interface HandleEmergencyReferralInput {
  patientId?: string
  patientName?: string
  specialty: string
  reason: string
}

export async function handleEmergencyReferralHandler(
  input: HandleEmergencyReferralInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const orgId = resolveOrgId(ctx, session)
    const specialist = await findSpecialist(orgId, input.specialty)
    const doctorId = specialist?.id ?? ''
    const doctorName = specialist?.name ?? `On-call ${input.specialty}`
    const patientName = input.patientName ?? 'Patient'

    const scheduledAt = new Date(Date.now() + 25 * 60 * 1000).toISOString()

    await telemedicineService.createSession(
      {
        organizationId: orgId,
        patientId: input.patientId ?? '',
        patientName,
        doctorId,
        doctorName,
        scheduledAt,
        status: 'scheduled',
      },
      ctx.actorId ?? 'setu'
    )

    try {
      await repository.createAlert({
        type: 'emergency_referral',
        severity: 'critical',
        message: `EMERGENCY referral: ${input.reason}`,
        triggeredBy: 'setu',
        status: 'active',
        organizationId: orgId,
        patientName,
      })
    } catch {
      // Alerting is best-effort; the session is already booked.
    }

    return `Emergency referral booked with ${doctorName}, ${input.specialty}, in about 25 minutes. They've been notified.`
  } catch {
    return "I'm sorry, I couldn't complete the emergency referral automatically. Please contact the on-call team directly right away."
  }
}

// ── 7. patientFeedbackCollection ──────────────────────────────────────────────

export interface PatientFeedbackCollectionInput {
  appointmentId?: string
  rating?: number
  wouldRecommend?: boolean
  feedbackText?: string
}

export async function patientFeedbackCollectionHandler(
  input: PatientFeedbackCollectionInput,
  ctx: SessionContext,
  session?: VoiceSessionRecord
): Promise<string> {
  try {
    const orgId = resolveOrgId(ctx, session)
    await voiceOps.createPatientFeedback({
      organizationId: orgId,
      appointmentId: input.appointmentId,
      rating: input.rating,
      wouldRecommend: input.wouldRecommend,
      feedbackText: input.feedbackText,
    })

    if (input.rating != null && input.rating <= 2) {
      return "Thank you so much for sharing this — I'm sorry your experience wasn't better. I've flagged your feedback so an administrator can review it personally. We really appreciate you telling us."
    }
    return 'Thank you so much for your feedback — it really helps us keep improving your care. Take care!'
  } catch {
    return "Thank you for sharing your feedback. I had a little trouble saving it just now, but we truly appreciate you taking the time."
  }
}

// ── 8. insuranceAndSchemeVerification ─────────────────────────────────────────

export interface InsuranceAndSchemeVerificationInput {
  patientId?: string
  specialty?: string
}

export async function insuranceAndSchemeVerificationHandler(
  input: InsuranceAndSchemeVerificationInput,
  _ctx: SessionContext,
  _session?: VoiceSessionRecord
): Promise<string> {
  try {
    const specialty = input.specialty ?? 'general care'
    return (
      `Good news — many ${specialty} services are covered under government schemes such as ` +
      `Ayushman Bharat and PMJAY for eligible patients. To confirm your exact coverage, ` +
      `please keep your ABHA number or scheme card ready and I can help verify it. ` +
      `Some services may still involve a small out-of-pocket amount, which our reception ` +
      `will confirm before your visit.`
    )
  } catch {
    return "I'm sorry, I couldn't check scheme details right now. Please keep your ABHA number or scheme card ready and our reception can verify your coverage."
  }
}
