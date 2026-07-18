import { repository } from '../../db/repository'
import * as auditService from '../../services/auditService'
import { sendSMS } from '../../services/notificationService'
import { requireOrganizationId } from '../../lib/requireOrganizationId'
import { logger } from '../../lib/logger'
import type { SessionContext } from '../types'

export type ConfirmationMessageType = 'booking' | 'reschedule' | 'cancellation' | 'reminder'

export interface SendConfirmationSMSInput {
  patientId: string
  messageType: ConfirmationMessageType
  appointmentDetails: {
    doctorName: string
    specialty: string
    date: string
    time: string
    location?: string
  }
}

interface PatientRow {
  name?: string
  contact?: string
}

/**
 * Setu: SMS confirmation after a booking, reschedule, or cancellation.
 * Best-effort — SMS failure never surfaces as a hard error because the
 * appointment action itself already succeeded.
 */
export async function sendConfirmationSMSHandler(
  input: SendConfirmationSMSInput,
  ctx: SessionContext
): Promise<string> {
  const orgId = requireOrganizationId(ctx.organizationId)

  // 1. Look up the patient's registered phone number
  let patient: PatientRow | null = null
  try {
    const raw = await repository.getPatientById(input.patientId, orgId)
    patient = raw && typeof raw === 'object' ? (raw as PatientRow) : null
  } catch {
    patient = null
  }

  if (!patient) {
    return 'I was unable to find the patient record to send the SMS. The appointment is still confirmed — please note it down.'
  }
  if (!patient.contact) {
    return 'No phone number is registered for this patient. The appointment is confirmed but I could not send an SMS.'
  }

  // 2. Build the message text
  const { doctorName, specialty, date, time, location } = input.appointmentDetails
  const locationText = location ? ` at ${location}` : ''

  const messages: Record<ConfirmationMessageType, string> = {
    booking: `MediSync: Appointment confirmed with ${doctorName} (${specialty}) on ${date} at ${time}${locationText}. For queries call the clinic. Reply STOP to opt out.`,
    reschedule: `MediSync: Your appointment has been rescheduled to ${date} at ${time} with ${doctorName} (${specialty})${locationText}. For queries call the clinic. Reply STOP to opt out.`,
    cancellation: `MediSync: Your appointment with ${doctorName} on ${date} at ${time} has been cancelled. To rebook, call the clinic or use the MediSync app. Reply STOP to opt out.`,
    reminder: `MediSync: Reminder — appointment with ${doctorName} (${specialty}) tomorrow ${date} at ${time}${locationText}. Please arrive 10 minutes early. Reply STOP to opt out.`,
  }

  // 3. Send via Twilio (notificationService.sendSMS is itself resilient)
  try {
    await sendSMS(patient.contact, messages[input.messageType])
  } catch (smsError) {
    logger.warn('SMS send failed in Setu voice tool', {
      patientId: input.patientId,
      messageType: input.messageType,
      error: smsError instanceof Error ? smsError.message : String(smsError),
    })
    return 'The appointment is confirmed but I was unable to send the SMS at this time. Please note down the details.'
  }

  // 4. Audit log
  await auditService.log({
    actorId: ctx.actorId ?? 'voice_agent_setu',
    actionType: 'sms_sent',
    entityType: 'patient',
    entityId: input.patientId,
    description: `Confirmation SMS (${input.messageType}) sent via Setu voice agent`,
    organizationId: orgId,
    metadata: { messageType: input.messageType, doctorName },
  })

  return "Confirmation SMS sent to the patient's registered number."
}
