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

export function getClerkErrorDetails(err: unknown): {
  status: number
  message: string
  codes: string[]
} {
  const fallback = {
    status: 500,
    message: err instanceof Error ? err.message : String(err),
    codes: [] as string[],
  }
  if (!err || typeof err !== 'object') return fallback

  const e = err as {
    status?: number
    message?: string
    errors?: Array<{ code?: string; message?: string; longMessage?: string }>
  }
  const codes = (e.errors ?? [])
    .map((item) => item.code)
    .filter((code): code is string => Boolean(code))
  const detail = (e.errors ?? [])
    .map((item) => item.longMessage || item.message)
    .filter(Boolean)
    .join('; ')

  return {
    status: typeof e.status === 'number' ? e.status : fallback.status,
    message: detail || e.message || fallback.message,
    codes,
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
