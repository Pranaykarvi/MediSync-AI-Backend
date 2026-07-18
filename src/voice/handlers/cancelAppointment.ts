import * as telemedicineService from '../../services/telemedicineService'
import * as auditService from '../../services/auditService'
import { requireOrganizationId } from '../../lib/requireOrganizationId'
import { logger } from '../../lib/logger'
import type { SessionContext } from '../types'

export interface CancelAppointmentInput {
  appointmentId: string
  reason: string
  patientConfirmed: boolean
}

const IST = 'Asia/Kolkata'

/**
 * Setu: cancel an existing appointment (telemedicine session). The agent must
 * read the appointment details back to the patient and only call with
 * patientConfirmed: true after an explicit yes.
 */
export async function cancelAppointmentHandler(
  input: CancelAppointmentInput,
  ctx: SessionContext
): Promise<string> {
  // 1. Refuse to execute without explicit patient confirmation
  if (!input.patientConfirmed) {
    return 'Patient confirmation is required before cancelling an appointment. Please confirm with the patient first.'
  }
  if (!input.appointmentId) {
    return 'I need the appointment ID to cancel it. Could you tell me which appointment you mean?'
  }

  const orgId = requireOrganizationId(ctx.organizationId)

  // 2. Fetch the appointment — org-scoped, so cross-tenant IDs read as not found
  let session
  try {
    session = await telemedicineService.getSession(input.appointmentId, orgId)
  } catch {
    return 'I could not find that appointment. It may have already been cancelled or the ID is incorrect.'
  }

  // 3. Cannot cancel an already-ended or already-cancelled appointment
  if (session.status === 'completed' || session.status === 'cancelled') {
    return `This appointment is already marked as ${session.status} and cannot be cancelled.`
  }

  // 4. In-progress appointments cannot be cancelled by voice
  const scheduledAt = new Date(session.scheduledAt)
  const hoursSinceScheduled = (Date.now() - scheduledAt.getTime()) / (1000 * 60 * 60)
  if (session.status === 'active' && hoursSinceScheduled > 1) {
    return 'This appointment is currently in progress and cannot be cancelled by voice. Please speak with the front desk directly.'
  }

  // 5. Execute the cancellation
  try {
    await telemedicineService.updateSession(
      input.appointmentId,
      {
        status: 'cancelled',
        notes: `Cancelled via voice agent (Setu). Reason: ${input.reason}`,
      },
      ctx.actorId ?? 'voice_agent_setu',
      orgId
    )
  } catch (err) {
    logger.warn('cancelAppointment voice tool failed', {
      appointmentId: input.appointmentId,
      error: err instanceof Error ? err.message : String(err),
    })
    return 'I was unable to cancel the appointment due to a technical issue. Please try again or contact the front desk.'
  }

  // 6. Audit log
  await auditService.log({
    actorId: ctx.actorId ?? 'voice_agent_setu',
    actionType: 'appointment_cancelled',
    entityType: 'telemedicine_session',
    entityId: input.appointmentId,
    description: `Appointment cancelled via Setu voice agent. Reason: ${input.reason}`,
    organizationId: orgId,
  })

  // 7. Voice-friendly confirmation with the scheduled time
  const formattedDate = scheduledAt.toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: IST,
  })
  const formattedTime = scheduledAt.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: IST,
  })

  return `Done. The appointment scheduled for ${formattedDate} at ${formattedTime} has been cancelled successfully. Is there anything else I can help you with?`
}
