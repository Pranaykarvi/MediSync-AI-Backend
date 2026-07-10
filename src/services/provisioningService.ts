import { v4 as uuidv4 } from 'uuid'
import { repository } from '../db/repository'
import { assertClerkConfigured, clerkClient, updateClerkUserMetadata } from '../lib/clerkClient'
import { generateSecureTempPassword } from '../lib/password'
import { logger } from '../lib/logger'
import { AppError } from '../middleware/errorHandler'
import { getAppLoginUrl, sendCredentialsEmail } from './emailService'
import * as platformAuditService from './platformAuditService'
import type { DemoRequest, OrganizationMember, OrgRole } from '../types/org'

function isOrgMember(value: unknown): value is OrganizationMember {
  return typeof value === 'object' && value !== null && 'clerkUserId' in value
}

function isDemoRequest(value: unknown): value is DemoRequest {
  return typeof value === 'object' && value !== null && 'hospitalName' in value
}

export async function createInvitedMember(params: {
  email: string
  role: OrgRole
  organizationId: string
  invitedByClerkId: string
  name?: string
  hospitalName?: string
}): Promise<{ clerkUserId: string; memberId: string }> {
  const tempPassword = generateSecureTempPassword()
  let clerkUserId: string

  if (clerkClient) {
    assertClerkConfigured()
    const clerkUser = await clerkClient.users.createUser({
      emailAddress: [params.email],
      password: tempPassword,
      skipPasswordChecks: true,
      publicMetadata: {
        mustResetPassword: true,
        role: params.role,
        organizationId: params.organizationId,
      },
    })
    clerkUserId = clerkUser.id
  } else {
    clerkUserId = `dev_${uuidv4()}`
    logger.warn('[dev] Clerk not configured — generated dev clerk user id', {
      clerkUserId,
      email: params.email,
      tempPassword,
    })
  }

  let member: unknown
  try {
    member = await repository.createOrganizationMember({
      organizationId: params.organizationId,
      clerkUserId,
      email: params.email,
      name: params.name,
      role: params.role,
      status: 'invited',
      mustResetPassword: true,
      invitedBy: params.invitedByClerkId,
    })
  } catch (dbError) {
    if (clerkClient && clerkUserId && !clerkUserId.startsWith('dev_')) {
      try {
        await clerkClient.users.deleteUser(clerkUserId)
        logger.warn('Rolled back Clerk user after DB insert failure', { clerkUserId })
      } catch (rollbackErr) {
        logger.error('Failed to roll back Clerk user — manual cleanup required', {
          clerkUserId,
          error: rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr),
        })
      }
    }
    throw dbError
  }

  if (!isOrgMember(member)) {
    throw new AppError(500, 'Failed to create organization member record')
  }

  // Always surface credentials clearly in server logs — Resend may be unset
  // or the invite email may land in spam; this is the bootstrap recovery path.
  logger.warn(
    [
      '',
      '============================================================',
      '  MEDISYNC INVITE CREDENTIALS (copy these now)',
      `  Email:         ${params.email}`,
      `  Temp password: ${tempPassword}`,
      `  Role:          ${params.role}`,
      `  Org ID:        ${params.organizationId}`,
      `  Clerk user:    ${clerkUserId}`,
      `  Login URL:     ${getAppLoginUrl()}`,
      '============================================================',
      '',
    ].join('\n')
  )

  await sendCredentialsEmail({
    to: params.email,
    tempPassword,
    role: params.role,
    loginUrl: getAppLoginUrl(),
    hospitalName: params.hospitalName,
  })

  await platformAuditService.logPlatform({
    actorClerkId: params.invitedByClerkId,
    actionType: 'member_invited',
    targetOrganizationId: params.organizationId,
    metadata: { email: params.email, role: params.role, memberId: member.id },
  })

  return { clerkUserId, memberId: member.id }
}

export async function resendMemberInvite(params: {
  memberId: string
  actorClerkId: string
  organizationId: string
}): Promise<void> {
  const memberRaw = await repository.getOrganizationMemberById(params.memberId)
  if (!isOrgMember(memberRaw)) {
    throw new AppError(404, 'Member not found')
  }
  if (memberRaw.organizationId !== params.organizationId) {
    throw new AppError(403, 'Member does not belong to this organization')
  }
  if (memberRaw.status === 'disabled') {
    throw new AppError(400, 'Cannot resend invite to a disabled member')
  }

  const tempPassword = generateSecureTempPassword()

  if (clerkClient) {
    await clerkClient.users.updateUser(memberRaw.clerkUserId, {
      password: tempPassword,
      skipPasswordChecks: true,
      publicMetadata: {
        mustResetPassword: true,
        role: memberRaw.role,
        organizationId: memberRaw.organizationId,
      },
    })
  } else {
    logger.warn('[dev] Resend invite temp password', {
      email: memberRaw.email,
      tempPassword,
    })
  }

  // Always surface credentials clearly in server logs — Resend may be unset
  // or the invite email may land in spam; this is the bootstrap recovery path.
  logger.warn(
    [
      '',
      '============================================================',
      '  MEDISYNC INVITE CREDENTIALS (copy these now)',
      `  Email:         ${memberRaw.email}`,
      `  Temp password: ${tempPassword}`,
      `  Role:          ${memberRaw.role}`,
      `  Org ID:        ${memberRaw.organizationId}`,
      `  Clerk user:    ${memberRaw.clerkUserId}`,
      `  Login URL:     ${getAppLoginUrl()}`,
      '============================================================',
      '',
    ].join('\n')
  )

  await repository.updateOrganizationMember(params.memberId, {
    mustResetPassword: true,
    status: 'invited',
    invitedAt: new Date().toISOString(),
  })

  await sendCredentialsEmail({
    to: memberRaw.email,
    tempPassword,
    role: memberRaw.role,
    loginUrl: getAppLoginUrl(),
  })

  await platformAuditService.logPlatform({
    actorClerkId: params.actorClerkId,
    actionType: 'invite_resent',
    targetOrganizationId: params.organizationId,
    metadata: { email: memberRaw.email, memberId: params.memberId },
  })
}

export async function approveDemoRequest(params: {
  demoRequestId: string
  actorClerkId: string
}): Promise<{ organizationId: string; memberId: string }> {
  const demoRaw = await repository.getDemoRequestById(params.demoRequestId)
  if (!isDemoRequest(demoRaw)) {
    throw new AppError(404, 'Demo request not found')
  }
  if (demoRaw.status !== 'pending') {
    throw new AppError(400, `Demo request is already ${demoRaw.status}`)
  }

  await repository.updateDemoRequest(params.demoRequestId, {
    status: 'in_progress',
    reviewedBy: params.actorClerkId,
    reviewedAt: new Date().toISOString(),
  })

  const org = await repository.createOrganization({
    name: demoRaw.hospitalName,
    type: 'district_hospital',
    tier: demoRaw.tierInterest ?? 'urban',
    subscriptionPlan: 'clinic',
    isActive: true,
  })

  const organizationId = String((org as { id: string }).id)

  const { memberId } = await createInvitedMember({
    email: demoRaw.contactEmail,
    name: demoRaw.contactName,
    role: 'hospital_admin',
    organizationId,
    invitedByClerkId: params.actorClerkId,
    hospitalName: demoRaw.hospitalName,
  })

  await repository.updateDemoRequest(params.demoRequestId, {
    status: 'approved',
    reviewedBy: params.actorClerkId,
    reviewedAt: new Date().toISOString(),
  })

  await platformAuditService.logPlatform({
    actorClerkId: params.actorClerkId,
    actionType: 'demo_request_approved',
    targetOrganizationId: organizationId,
    description: `Approved demo request for ${demoRaw.hospitalName}`,
    metadata: { demoRequestId: params.demoRequestId, contactEmail: demoRaw.contactEmail },
  })

  await platformAuditService.logPlatform({
    actorClerkId: params.actorClerkId,
    actionType: 'organization_provisioned',
    targetOrganizationId: organizationId,
    description: `Provisioned organization ${demoRaw.hospitalName}`,
  })

  return { organizationId, memberId }
}

export async function rejectDemoRequest(params: {
  demoRequestId: string
  actorClerkId: string
  reason?: string
}): Promise<void> {
  const demoRaw = await repository.getDemoRequestById(params.demoRequestId)
  if (!isDemoRequest(demoRaw)) {
    throw new AppError(404, 'Demo request not found')
  }
  if (demoRaw.status !== 'pending') {
    throw new AppError(400, `Demo request is already ${demoRaw.status}`)
  }

  await repository.updateDemoRequest(params.demoRequestId, {
    status: 'rejected',
    reviewedBy: params.actorClerkId,
    reviewedAt: new Date().toISOString(),
  })

  await platformAuditService.logPlatform({
    actorClerkId: params.actorClerkId,
    actionType: 'demo_request_rejected',
    description: `Rejected demo request for ${demoRaw.hospitalName}`,
    metadata: { demoRequestId: params.demoRequestId, reason: params.reason },
  })
}

export async function completePasswordReset(clerkUserId: string): Promise<void> {
  const memberRaw = await repository.getOrganizationMemberByClerkId(clerkUserId)
  if (!isOrgMember(memberRaw)) {
    throw new AppError(404, 'Organization member not found')
  }

  const updated = await repository.updateOrganizationMember(memberRaw.id, {
    mustResetPassword: false,
    status: 'active',
    activatedAt: new Date().toISOString(),
  })
  if (!updated) {
    throw new AppError(500, 'Failed to clear must_reset_password on organization member')
  }

  if (clerkClient) {
    await updateClerkUserMetadata(clerkUserId, {
      mustResetPassword: false,
      role: memberRaw.role,
      organizationId: memberRaw.organizationId,
    })
  } else {
    logger.warn('Clerk not configured — skipped clearing mustResetPassword in publicMetadata', {
      clerkUserId,
    })
  }
}
