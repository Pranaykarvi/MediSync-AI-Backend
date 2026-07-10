import { env } from '../config/env'
import { logger } from '../lib/logger'

export async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  if (!env.RESEND_API_KEY) {
    logger.info('Email notification (log-only fallback)', { to: '[REDACTED]', subject })
    return
  }
  try {
    const { Resend } = await import('resend')
    const resend = new Resend(env.RESEND_API_KEY)
    await resend.emails.send({
      from: env.RESEND_FROM_EMAIL,
      to,
      subject,
      html,
    })
  } catch (error) {
    logger.warn('Email send failed', { error: error instanceof Error ? error.message : String(error) })
  }
}

export async function sendSMS(to: string, message: string): Promise<void> {
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) {
    logger.info('SMS notification (log-only fallback)', { to: '[REDACTED]', messageLength: message.length })
    return
  }
  try {
    const twilio = (await import('twilio')).default
    const client = twilio(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN)
    await client.messages.create({
      from: env.TWILIO_FROM_NUMBER,
      to,
      body: message,
    })
  } catch (error) {
    logger.warn('SMS send failed', { error: error instanceof Error ? error.message : String(error) })
  }
}

export async function sendWhatsApp(_to: string, message: string): Promise<void> {
  logger.info('WhatsApp notification (log-only fallback)', { messageLength: message.length })
}

export async function notifyDoctorCriticalAlert(
  doctorPhone: string,
  doctorEmail: string,
  alert: { type: string; patientName: string; message: string; caseId: string }
): Promise<void> {
  const text = `Critical alert (${alert.type}) for case ${alert.caseId}: ${alert.message}`
  await Promise.all([
    sendSMS(doctorPhone, text),
    sendEmail(doctorEmail, `MediSync Critical Alert — ${alert.type}`, `<p>${text}</p>`),
  ])
}

export async function sendPatientIntakeLink(
  patientPhone: string,
  intakeUrl: string,
  _language = 'en-IN'
): Promise<void> {
  await sendSMS(patientPhone, `MediSync: complete your symptom intake before your visit: ${intakeUrl}`)
}

export async function sendPatientFollowUpReminder(
  patientPhone: string,
  _patientName: string,
  followUpDate: string,
  _language: string
): Promise<void> {
  await sendSMS(patientPhone, `MediSync reminder: follow-up scheduled on ${followUpDate}`)
}
