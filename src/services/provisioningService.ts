import { v4 as uuidv4 } from 'uuid'
import { repository } from '../db/repository'
import {
  assertClerkConfigured,
  clerkClient,
  getClerkErrorDetails,
  updateClerkUserMetadata,
} from '../lib/clerkClient'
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

function splitName(name?: string): { firstName?: string; lastName?: string } {
  const trimmed = name?.trim()
  if (!trimmed) return {}
  const [firstName, ...rest] = trimmed.split(/\s+/)
  return {
    firstName,
    lastName: rest.length > 0 ? rest.join(' ') : undefined,
  }
}

async function findExistingClerkUserId(email: string): Promise<string | null> {
  if (!clerkClient) return null
  const list = await clerkClient.users.getUserList({
    emailAddress: [email],
    limit: 1,
  })
  return list.data[0]?.id ?? null
}

async function ensureClerkUserForInvite(params: {
  email: string
  name?: string
  role: OrgRole
  organizationId: string
  tempPassword: string
}): Promise<{ clerkUserId: string; created: boolean }> {
  assertClerkConfigured()
  const { firstName, lastName } = splitName(params.name)

  try {
    const clerkUser = await clerkClient!.users.createUser({
      emailAddress: [params.email],
      password: params.tempPassword,
      firstName,
      lastName,
      skipPasswordChecks: true,
      skipPasswordRequirement: true,
      publicMetadata: {
        mustResetPassword: true,
        role: params.role,
        organizationId: params.organizationId,
      },
    })
    return { clerkUserId: clerkUser.id, created: true }
  } catch (err) {
    const details = getClerkErrorDetails(err)
    logger.warn('Clerk createUser failed', {
      email: params.email,
      status: details.status,
      codes: details.codes,
      message: details.message,
    })

    const alreadyExists =
      details.codes.some(
        (code) =>
          code === 'form_identifier_exists' ||
          code === 'form_email_address_exists' ||
          code.includes('identifier_exists')
      ) || /already exists|taken|identifier/i.test(details.message)

    if (!alreadyExists) {
      throw new AppError(
        details.status >= 400 && details.status < 500 ? details.status : 400,
        `Could not create Clerk user: ${details.message}`
      )
    }

    const existingId = await findExistingClerkUserId(params.email)
    if (!existingId) {
      throw new AppError(
        409,
        `A Clerk account already exists for ${params.email}, but it could not be loaded`
      )
    }

    const existingMember = await repository.getOrganizationMemberByClerkId(existingId)
    if (isOrgMember(existingMember)) {
      if (existingMember.organizationId === params.organizationId) {
        throw new AppError(409, `${params.email} is already a member of this organization`)
      }
      throw new AppError(
        409,
        `${params.email} already belongs to another MediSync organization`
      )
    }

    await clerkClient!.users.updateUser(existingId, {
      password: params.tempPassword,
      skipPasswordChecks: true,
      firstName,
      lastName,
    })
    await updateClerkUserMetadata(existingId, {
      mustResetPassword: true,
      role: params.role,
      organizationId: params.organizationId,
    })

    logger.info('Reusing existing Clerk user for invite', {
      email: params.email,
      clerkUserId: existingId,
    })
    return { clerkUserId: existingId, created: false }
  }
}

export async function createInvitedMember(params: {
  email: string
  role: OrgRole
  organizationId: string
  invitedByClerkId: string
  name?: string
  hospitalName?: string
}): Promise<{ clerkUserId: string; memberId: string }> {
  const email = params.email.trim().toLowerCase()
  const existingMembers = await repository.listOrganizationMembers(params.organizationId)
  const alreadyInOrg = existingMembers.some(
    (row) => isOrgMember(row) && row.email.toLowerCase() === email
  )
  if (alreadyInOrg) {
    throw new AppError(409, `${email} is already a member of this organization`)
  }

  const tempPassword = generateSecureTempPassword()
  let clerkUserId: string
  let createdClerkUser = false

  if (clerkClient) {
    const ensured = await ensureClerkUserForInvite({
      email,
      name: params.name,
      role: params.role,
      organizationId: params.organizationId,
      tempPassword,
    })
    clerkUserId = ensured.clerkUserId
    createdClerkUser = ensured.created
  } else {
    clerkUserId = `dev_${uuidv4()}`
    createdClerkUser = true
    logger.warn('[dev] Clerk not configured — generated dev clerk user id', {
      clerkUserId,
      email,
      tempPassword,
    })
  }

  let member: unknown
  try {
    member = await repository.createOrganizationMember({
      organizationId: params.organizationId,
      clerkUserId,
      email,
      name: params.name,
      role: params.role,
      status: 'invited',
      mustResetPassword: true,
      invitedBy: params.invitedByClerkId,
    })
  } catch (dbError) {
    if (clerkClient && createdClerkUser && clerkUserId && !clerkUserId.startsWith('dev_')) {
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
    const message = dbError instanceof Error ? dbError.message : String(dbError)
    if (/duplicate|unique|already exists/i.test(message)) {
      throw new AppError(409, `${email} is already linked to a MediSync account`)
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
      `  Email:         ${email}`,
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
    to: email,
    tempPassword,
    role: params.role,
    loginUrl: getAppLoginUrl(),
    hospitalName: params.hospitalName,
  })

  await platformAuditService.logPlatform({
    actorClerkId: params.invitedByClerkId,
    actionType: 'member_invited',
    targetOrganizationId: params.organizationId,
    metadata: { email, role: params.role, memberId: member.id },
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
    try {
      await clerkClient.users.updateUser(memberRaw.clerkUserId, {
        password: tempPassword,
        skipPasswordChecks: true,
      })
      await updateClerkUserMetadata(memberRaw.clerkUserId, {
        mustResetPassword: true,
        role: memberRaw.role,
        organizationId: memberRaw.organizationId,
      })
    } catch (err) {
      const details = getClerkErrorDetails(err)
      throw new AppError(
        details.status >= 400 && details.status < 500 ? details.status : 400,
        `Could not reset invite password: ${details.message}`
      )
    }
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

  // Mark in_progress BEFORE any Clerk / provisioning work so a concurrent
  // approval attempt fails the pending-status check above instead of
  // double-provisioning the organization.
  await repository.updateDemoRequest(params.demoRequestId, {
    status: 'in_progress',
    reviewedBy: params.actorClerkId,
    reviewedAt: new Date().toISOString(),
  })

  let organizationId: string
  let memberId: string

  try {
    const org = await repository.createOrganization({
      name: demoRaw.hospitalName,
      type: 'district_hospital',
      tier: demoRaw.tierInterest ?? 'urban',
      subscriptionPlan: 'clinic',
      isActive: true,
    })

    organizationId = String((org as { id: string }).id)

    const invited = await createInvitedMember({
      email: demoRaw.contactEmail,
      name: demoRaw.contactName,
      role: 'hospital_admin',
      organizationId,
      invitedByClerkId: params.actorClerkId,
      hospitalName: demoRaw.hospitalName,
    })
    memberId = invited.memberId
  } catch (err) {
    // Reset so the request can be retried after the failure is addressed.
    // (createInvitedMember already rolls back any Clerk user it created.)
    try {
      await repository.updateDemoRequest(params.demoRequestId, { status: 'pending' })
    } catch (resetErr) {
      logger.error('Failed to reset demo request to pending after provisioning failure', {
        demoRequestId: params.demoRequestId,
        error: resetErr instanceof Error ? resetErr.message : String(resetErr),
      })
    }
    throw err
  }

  // Only after full success does the request become approved.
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
