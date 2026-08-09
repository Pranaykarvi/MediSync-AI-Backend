import { env } from '../config/env'
import { sendEmail } from './notificationService'
import type { OrgRole } from '../types/org'

const ROLE_LABELS: Record<OrgRole, string> = {
  hospital_admin: 'Hospital Administrator',
  doctor: 'Doctor',
  nurse: 'Nurse',
  front_desk: 'Front Desk',
  community_health_worker: 'Community Health Worker',
}

export async function sendCredentialsEmail(params: {
  to: string
  tempPassword: string
  role: OrgRole
  loginUrl: string
  hospitalName?: string
}): Promise<void> {
  const roleLabel = ROLE_LABELS[params.role]
  const subject = `Your MediSync AI account — ${roleLabel}`
  const html = `
    <div style="font-family: Inter, system-ui, sans-serif; max-width: 520px; margin: 0 auto; color: #111;">
      <h2 style="font-size: 18px; margin-bottom: 8px;">Welcome to MediSync AI</h2>
      ${params.hospitalName ? `<p style="color: #444;">Organization: <strong>${params.hospitalName}</strong></p>` : ''}
      <p style="color: #444;">Your account has been created with the role <strong>${roleLabel}</strong>.</p>
      <p style="color: #444;">Sign in at <a href="${params.loginUrl}">${params.loginUrl}</a> using:</p>
      <ul style="background: #f5f5f5; padding: 16px 24px; border-radius: 8px; list-style: none;">
        <li><strong>Email:</strong> ${params.to}</li>
        <li><strong>Temporary password:</strong> <code>${params.tempPassword}</code></li>
      </ul>
      <p style="color: #777; font-size: 13px;">You will be required to set a new password on first login. This temporary password expires in 7 days.</p>
    </div>
  `
  await sendEmail(params.to, subject, html)
}

export async function sendFollowUpReminder(params: {
  to: string
  doctorName: string
  patientName: string
  caseId?: string | null
  diagnosis?: string | null
  icdCode?: string | null
  followUpDate: string
}): Promise<void> {
  const subject = `Follow-up due tomorrow: ${params.patientName}`
  const html = `
    <div style="font-family: Inter, system-ui, sans-serif; max-width: 520px; margin: 0 auto; color: #111;">
      <h2 style="font-size: 18px; margin-bottom: 8px;">Follow-up reminder</h2>
      <p style="color: #444;">Dear ${params.doctorName || 'Doctor'},</p>
      <p style="color: #444;">A patient follow-up is due tomorrow:</p>
      <ul style="background: #f5f5f5; padding: 16px 24px; border-radius: 8px; list-style: none;">
        <li><strong>Patient:</strong> ${params.patientName}</li>
        ${params.caseId ? `<li><strong>Case ID:</strong> ${params.caseId}</li>` : ''}
        ${params.diagnosis ? `<li><strong>Diagnosis:</strong> ${params.diagnosis}${params.icdCode ? ` (${params.icdCode})` : ''}</li>` : ''}
        <li><strong>Follow-up date:</strong> ${new Date(params.followUpDate).toLocaleDateString('en-IN')}</li>
      </ul>
    </div>
  `
  await sendEmail(params.to, subject, html)
}

export function getAppLoginUrl(): string {
  return env.APP_LOGIN_URL
}
