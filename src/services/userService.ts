import { repository } from '../db/repository'
import * as auditService from './auditService'
import { requireOrganizationId } from '../lib/requireOrganizationId'
import * as provisioningService from './provisioningService'
import { AppError } from '../middleware/errorHandler'
import type { OrganizationMember } from '../types/org'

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

  if (process.env.NODE_ENV === 'development') {
    return {
      id: userId,
      clerkId: userId,
      email: 'dev@medisync.space',
      name: 'Dev User',
      role: 'hospital_admin',
      orgId: 'org-default',
      isActive: true,
      mustResetPassword: false,
      createdAt: new Date().toISOString(),
    }
  }

  throw new AppError(404, 'User not found')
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

export async function inviteUser(email: string, role: string, actorId = 'system'): Promise<void> {
  await auditService.log({
    actorId,
    actionType: 'user_invite',
    entityType: 'user',
    entityId: email,
    description: role,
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
