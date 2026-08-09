import { repository } from '../db/repository'
import * as auditService from './auditService'
import { logger } from '../lib/logger'
import { requireOrganizationId } from '../lib/requireOrganizationId'
import * as provisioningService from './provisioningService'
import { AppError } from '../middleware/errorHandler'
import type { OrganizationMember, OrgRole } from '../types/org'

export interface UserRecord {
  id: string
  clerkId: string
  email: string
  name: string
  role: string
  specialty?: string
  orgId: string
  organizationId?: string
  isActive: boolean
  mustResetPassword?: boolean
  memberStatus?: string
  createdAt: string
}

function isOrgMember(value: unknown): value is OrganizationMember {
  return typeof value === 'object' && value !== null && 'clerkUserId' in value
}

function memberToUserRecord(member: OrganizationMember): UserRecord {
  return {
    id: member.id,
    clerkId: member.clerkUserId,
    email: member.email,
    name: member.name ?? member.email,
    role: member.role,
    orgId: member.organizationId,
    organizationId: member.organizationId,
    isActive: member.status !== 'disabled',
    mustResetPassword: member.mustResetPassword,
    memberStatus: member.status,
    createdAt: member.createdAt,
  }
}

export async function getCurrentUser(userId: string): Promise<UserRecord> {
  const memberRaw = await repository.getOrganizationMemberByClerkId(userId)
  if (isOrgMember(memberRaw)) {
    return memberToUserRecord(memberRaw)
  }

  // SECURITY: never fabricate an admin session. A clerk_user_id that is not a
  // member of any organization has no access, in every environment.
  if (process.env.NODE_ENV === 'development') {
    logger.warn(
      `DEV: clerk_user_id ${userId} not found in organization_members. ` +
        `Run migrations and seed a test user via POST /org/members.`
    )
  }
  throw new AppError(
    403,
    'User not found in organization. Contact your administrator.',
    'USER_NOT_IN_ORG'
  )
}

export async function completePasswordReset(userId: string): Promise<UserRecord> {
  await provisioningService.completePasswordReset(userId)
  return getCurrentUser(userId)
}

export async function updateCurrentUser(
  userId: string,
  updates: Partial<UserRecord>,
  actorId = 'system'
): Promise<UserRecord> {
  const current = await getCurrentUser(userId)
  const memberRaw = await repository.getOrganizationMemberByClerkId(userId)
  if (isOrgMember(memberRaw)) {
    const memberUpdates: Record<string, unknown> = {}
    if (updates.name) memberUpdates.name = updates.name
    if (typeof updates.specialty === 'string') memberUpdates.specialization = updates.specialty.trim() || null
    if (Object.keys(memberUpdates).length > 0) {
      await repository.updateOrganizationMember(memberRaw.id, memberUpdates)
    }
  }
  await auditService.log({
    actorId,
    actionType: 'settings_updated',
    entityType: 'user',
    entityId: current.id,
    description: 'User preferences updated',
  })
  return getCurrentUser(userId)
}

export async function listUsers(organizationId?: string): Promise<UserRecord[]> {
  requireOrganizationId(organizationId)
  const results = await repository.listUsers(organizationId)
  return results.filter((u): u is UserRecord => typeof u === 'object' && u !== null)
}

/** Roles a hospital admin may invite (never another hospital_admin via invite). */
const INVITABLE_ROLES: OrgRole[] = ['doctor', 'nurse', 'front_desk', 'community_health_worker']

/**
 * Invite a user to the organization. Previously a no-op audit stub; now
 * delegates to the shared provisioning path (Clerk user + organization_members
 * row + credentials email + platform audit), the same logic used by
 * POST /org/members.
 */
export async function inviteUser(
  email: string,
  role: string,
  organizationId?: string,
  invitedByClerkId = 'system',
  name?: string
): Promise<{ clerkUserId: string; memberId: string }> {
  const orgId = requireOrganizationId(organizationId)
  if (!INVITABLE_ROLES.includes(role as OrgRole)) {
    throw new AppError(400, `Invalid role: ${role}`, 'INVALID_ROLE')
  }
  return provisioningService.createInvitedMember({
    email: email.trim().toLowerCase(),
    role: role as OrgRole,
    organizationId: orgId,
    invitedByClerkId,
    name,
  })
}

export async function updateUserRole(
  userId: string,
  role: string,
  actorId = 'system'
): Promise<UserRecord> {
  const updated = await repository.updateUser(userId, { role })
  if (!updated || typeof updated !== 'object') {
    throw new AppError(404, 'User not found')
  }
  await auditService.log({
    actorId,
    actionType: 'user_role_updated',
    entityType: 'user',
    entityId: userId,
    description: role,
  })
  return updated as UserRecord
}

export async function deactivateUser(userId: string, actorId = 'system'): Promise<void> {
  const updated = await repository.updateUser(userId, { isActive: false })
  if (!updated) {
    throw new AppError(404, 'User not found')
  }
  await auditService.log({
    actorId,
    actionType: 'user_deactivated',
    entityType: 'user',
    entityId: userId,
    description: 'User deactivated',
  })
}

export async function getOrgMembers(organizationId?: string): Promise<UserRecord[]> {
  const orgId = requireOrganizationId(organizationId)
  const members = await repository.listOrganizationMembers(orgId)
  return members.filter(isOrgMember).map(memberToUserRecord)
}
