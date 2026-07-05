import type { Request, Response, NextFunction, RequestHandler } from 'express'
import { getAuth, clerkMiddleware as clerkMiddlewareFactory } from '@clerk/express'
import { env } from '../config/env'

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
  if (env.NODE_ENV === 'development' && typeof devUserId === 'string' && devUserId) {
    req.auth = { userId: devUserId, orgId: env.ORG_ID }
    next()
    return
  }

  if (env.NODE_ENV === 'development' && !isClerkConfigured) {
    req.auth = { userId: 'dev-user', orgId: env.ORG_ID }
    next()
    return
  }

  const auth = getAuth(req)
  if (!auth.userId) {
    res.status(401).json({
      error: 'Unauthorized',
      message: 'Valid authentication required',
    })
    return
  }

  req.auth = {
    userId: auth.userId,
    orgId: auth.orgId ?? env.ORG_ID,
  }
  next()
}
