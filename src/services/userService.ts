import { repository } from '../db/repository'
import * as auditService from './auditService'
import { AppError } from '../middleware/errorHandler'

export interface UserRecord {
  id: string
  clerkId: string
  email: string
  name: string
  role: string
  specialty?: string
  orgId: string
  isActive: boolean
  createdAt: string
}

function isUser(value: unknown): value is UserRecord {
  return typeof value === 'object' && value !== null && 'email' in value
}

export async function listUsers(): Promise<UserRecord[]> {
  const results = await repository.listUsers()
  return results.filter(isUser)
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
  if (!isUser(updated)) {
    throw new AppError(404, 'User not found')
  }
  await auditService.log({
    actorId,
    actionType: 'user_role_updated',
    entityType: 'user',
    entityId: userId,
    description: role,
  })
  return updated
}

export async function deactivateUser(userId: string, actorId = 'system'): Promise<void> {
  const updated = await repository.updateUser(userId, { isActive: false })
  if (!isUser(updated)) {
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

export async function getCurrentUser(userId: string): Promise<UserRecord> {
  const users = await listUsers()
  const found = users.find((u) => u.clerkId === userId || u.id === userId)
  if (!found) {
    return {
      id: userId,
      clerkId: userId,
      email: 'dev@medisync.space',
      name: 'Dev User',
      role: 'doctor',
      orgId: 'org-default',
      isActive: true,
      createdAt: new Date().toISOString(),
    }
  }
  return found
}

export async function updateCurrentUser(
  userId: string,
  updates: Partial<UserRecord>,
  actorId = 'system'
): Promise<UserRecord> {
  const current = await getCurrentUser(userId)
  const merged = { ...current, ...updates, id: current.id, clerkId: current.clerkId }
  await auditService.log({
    actorId,
    actionType: 'settings_updated',
    entityType: 'user',
    entityId: current.id,
    description: 'User preferences updated',
  })
  return merged
}

export async function getOrgMembers(): Promise<UserRecord[]> {
  return listUsers()
}
