import type { Request, Response, NextFunction, RequestHandler } from 'express'
import { getAuth, clerkMiddleware as clerkMiddlewareFactory } from '@clerk/express'
import { env } from '../config/env'
import { ORG_ROLES, type OrgRole } from '../types/org'

declare global {
  namespace Express {
    interface Request {
      auth: {
        userId: string
        orgId?: string
      }
    }
  }
}

const isClerkConfigured = Boolean(env.CLERK_SECRET_KEY && env.CLERK_PUBLISHABLE_KEY)

function parseDevRole(header: string | string[] | undefined): OrgRole {
  const raw = Array.isArray(header) ? header[0] : header
  if (raw && (ORG_ROLES as readonly string[]).includes(raw)) {
    return raw as OrgRole
  }
  return 'front_desk'
}

export const clerkMiddleware: RequestHandler = isClerkConfigured
  ? clerkMiddlewareFactory()
  : (_req, _res, next) => {
      next()
    }

export const requireAuth = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const devUserId = req.headers['x-dev-user-id']
  const devOrgId = req.headers['x-dev-org-id']

  if (env.NODE_ENV === 'development' && typeof devUserId === 'string' && devUserId) {
    const orgId =
      typeof devOrgId === 'string' && devOrgId ? devOrgId : env.ORG_ID
    req.auth = { userId: devUserId, orgId }
    next()
    return
  }

  if (env.NODE_ENV === 'development' && !isClerkConfigured) {
    req.auth = { userId: 'dev-user', orgId: env.ORG_ID }
    next()
    return
  }

  // A malformed/expired token can make getAuth throw — that must be a 401, not a 500.
  let auth: ReturnType<typeof getAuth>
  try {
    auth = getAuth(req)
  } catch {
    res.status(401).json({ error: 'Unauthorized', message: 'Invalid session', code: 'INVALID_SESSION' })
    return
  }

  if (!auth.userId) {
    res.status(401).json({
      error: 'Unauthorized',
      message: 'Authentication required',
      code: 'AUTH_REQUIRED',
    })
    return
  }

  req.auth = {
    userId: auth.userId,
    orgId: auth.orgId ?? env.ORG_ID,
  }
  next()
}

/** Exposed for loadOrganizationMember to synthesize dev members with x-dev-role. */
export function getDevRoleFromRequest(req: { headers: Record<string, unknown> }): OrgRole {
  return parseDevRole(req.headers['x-dev-role'] as string | string[] | undefined)
}
