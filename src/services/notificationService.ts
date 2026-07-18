import { env } from '../config/env'
import { logger } from '../lib/logger'
import { withResilience } from '../lib/withResilience'

export async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  if (!env.RESEND_API_KEY) {
    logger.info('Email notification (log-only fallback)', { to: '[REDACTED]', subject })
    return
  }
  const { Resend } = await import('resend')
  const resend = new Resend(env.RESEND_API_KEY)
  await withResilience(
    async () => {
      await resend.emails.send({
        from: env.RESEND_FROM_EMAIL,
        to,
        subject,
        html,
      })
      return true
    },
    { timeoutMs: 10_000, retries: 2, circuitKey: 'resend', fallback: false }
  )
}

export async function sendSMS(to: string, message: string): Promise<void> {
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) {
    logger.info('SMS notification (log-only fallback)', { to: '[REDACTED]', messageLength: message.length })
    return
  }
  const twilio = (await import('twilio')).default
  const client = twilio(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN)
  await withResilience(
    async () => {
      await client.messages.create({
        from: env.TWILIO_FROM_NUMBER,
        to,
        body: message,
      })
      return true
    },
    { timeoutMs: 10_000, retries: 2, circuitKey: 'twilio', fallback: false }
  )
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
