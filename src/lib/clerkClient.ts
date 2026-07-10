import { createClerkClient } from '@clerk/backend'
import { env } from '../config/env'
import { logger } from './logger'

const isClerkConfigured = Boolean(env.CLERK_SECRET_KEY)

export const clerkClient = isClerkConfigured
  ? createClerkClient({ secretKey: env.CLERK_SECRET_KEY! })
  : null

export function assertClerkConfigured(): void {
  if (!clerkClient) {
    throw new Error('Clerk is not configured. Set CLERK_SECRET_KEY in the environment.')
  }
}

export async function getClerkUserMetadata(userId: string): Promise<Record<string, unknown>> {
  if (!clerkClient) return {}
  try {
    const user = await clerkClient.users.getUser(userId)
    return (user.publicMetadata ?? {}) as Record<string, unknown>
  } catch (err) {
    logger.warn('Failed to fetch Clerk user metadata', { userId, err })
    return {}
  }
}

export async function updateClerkUserMetadata(
  userId: string,
  metadata: Record<string, unknown>
): Promise<void> {
  assertClerkConfigured()
  // Merge (not replace) so we don't wipe unrelated publicMetadata keys.
  // updateUser({ publicMetadata }) is deprecated and can race with client reload.
  await clerkClient!.users.updateUserMetadata(userId, {
    publicMetadata: metadata,
  })
}
