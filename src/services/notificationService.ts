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

export async function sendWhatsApp(to: string, message: string): Promise<void> {
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) {
    logger.info('WhatsApp notification (log-only fallback)', {
      to: '[REDACTED]',
      messageLength: message.length,
    })
    return
  }
  const from = env.TWILIO_WHATSAPP_FROM || '+14155238886' // Twilio sandbox default
  const twilio = (await import('twilio')).default
  const client = twilio(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN)
  // WhatsApp is non-critical: never throw. The circuit breaker returns the
  // fallback on failure and we log rather than propagate.
  const ok = await withResilience(
    async () => {
      await client.messages.create({
        from: `whatsapp:${from}`,
        to: `whatsapp:${to}`,
        body: message,
      })
      return true
    },
    { timeoutMs: 10_000, retries: 2, circuitKey: 'twilio', fallback: false }
  )
  if (ok) {
    logger.info('WhatsApp sent', { to: `${to.slice(0, 6)}***` })
  } else {
    logger.warn('WhatsApp send failed (non-critical)', { to: `${to.slice(0, 6)}***` })
  }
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
