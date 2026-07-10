import type { RequestHandler } from 'express'
import { getAuth } from '@clerk/express'
import { differenceInDays } from 'date-fns'
import { env } from '../config/env'
import { getClerkUserMetadata } from '../lib/clerkClient'
import { repository } from '../db/repository'
import { getDevRoleFromRequest } from './auth'
import type { OrganizationMember, OrgRole } from '../types/org'

declare global {
  namespace Express {
    interface Request {
      member?: OrganizationMember
    }
  }
}

function isOrgMember(value: unknown): value is OrganizationMember {
  return typeof value === 'object' && value !== null && 'role' in value && 'organizationId' in value
}

function synthesizeDevMember(req: {
  auth?: { userId: string; orgId?: string }
  headers: Record<string, unknown>
}): OrganizationMember {
  const now = new Date().toISOString()
  const role = getDevRoleFromRequest(req)
  const organizationId = String(req.auth?.orgId ?? env.ORG_ID)
  return {
    id: 'dev-synthetic-member',
    organizationId,
    clerkUserId: req.auth!.userId,
    email: `${req.auth!.userId}@dev.local`,
    name: `Dev ${role}`,
    role,
    status: 'active',
    mustResetPassword: false,
    invitedAt: now,
    createdAt: now,
    updatedAt: now,
  }
}

const PASSWORD_RESET_EXEMPT_PATHS = [
  '/users/me',
  '/users/me/complete-password-reset',
]

export const loadOrganizationMember: RequestHandler = async (req, _res, next) => {
  try {
    const userId = req.auth?.userId
    if (!userId) {
      next()
      return
    }

    const memberRaw = await repository.getOrganizationMemberByClerkId(userId)
    if (isOrgMember(memberRaw)) {
      req.member = memberRaw
      if (req.auth) req.auth.orgId = memberRaw.organizationId
      next()
      return
    }

    if (env.NODE_ENV === 'development') {
      req.member = synthesizeDevMember(req)
      if (req.auth) req.auth.orgId = req.member.organizationId
    }

    next()
  } catch {
    if (env.NODE_ENV === 'development' && req.auth?.userId) {
      req.member = synthesizeDevMember(req)
      if (req.auth) req.auth.orgId = req.member.organizationId
    }
    next()
  }
}

export const enforceMemberAccess: RequestHandler = (req, res, next) => {
  if (!req.member) {
    res.status(403).json({
      error: 'Forbidden',
      message: 'No organization membership found for this account',
      code: 'NO_MEMBERSHIP',
    })
    return
  }

  if (req.member.status === 'disabled') {
    res.status(403).json({
      error: 'Forbidden',
      message: 'Your account has been disabled. Contact your hospital administrator.',
      code: 'ACCOUNT_DISABLED',
    })
    return
  }

  const isExempt = PASSWORD_RESET_EXEMPT_PATHS.some((p) => req.originalUrl.includes(p))

  if (req.member.mustResetPassword && !isExempt) {
    res.status(403).json({
      error: 'Forbidden',
      message: 'Password reset required before accessing the application',
      code: 'PASSWORD_RESET_REQUIRED',
    })
    return
  }

  if (
    req.member.mustResetPassword &&
    !isExempt &&
    req.member.invitedAt &&
    differenceInDays(new Date(), new Date(req.member.invitedAt)) > env.TEMP_PASSWORD_EXPIRY_DAYS
  ) {
    res.status(403).json({
      error: 'Forbidden',
      message: 'Your temporary password has expired. Contact your administrator to resend the invite.',
      code: 'STALE_INVITE',
    })
    return
  }

  next()
}

export const requirePlatformAdmin: RequestHandler = async (req, res, next) => {
  if (env.NODE_ENV === 'development' && req.headers['x-dev-platform-admin'] === 'true') {
    next()
    return
  }

  const userId = req.auth?.userId
  if (!userId) {
    res.status(401).json({ error: 'Unauthorized' })
    return
  }

  const metadata = await getClerkUserMetadata(userId)
  if (metadata.platformRole !== 'super_admin') {
    res.status(403).json({
      error: 'Forbidden',
      message: 'Platform administrator access required',
      code: 'PLATFORM_ADMIN_REQUIRED',
    })
    return
  }

  next()
}

export const requireHospitalAdmin: RequestHandler = (req, res, next) => {
  if (!req.member || req.member.role !== 'hospital_admin') {
    res.status(403).json({
      error: 'Forbidden',
      message: 'Hospital administrator access required',
      code: 'HOSPITAL_ADMIN_REQUIRED',
    })
    return
  }

  next()
}

export function requireRole(...roles: OrgRole[]): RequestHandler {
  return (req, res, next) => {
    if (!req.member || !roles.includes(req.member.role)) {
      res.status(403).json({
        error: 'Forbidden',
        message: 'Insufficient permissions for this action',
        code: 'INSUFFICIENT_ROLE',
      })
      return
    }

    next()
  }
}

export const requireClerkAuthForPlatform: RequestHandler = (req, res, next) => {
  if (env.NODE_ENV === 'development' && req.headers['x-dev-platform-admin'] === 'true') {
    req.auth = { userId: 'dev-platform-admin', orgId: env.ORG_ID }
    next()
    return
  }

  const auth = getAuth(req)
  if (!auth.userId) {
    res.status(401).json({ error: 'Unauthorized' })
    return
  }

  req.auth = { userId: auth.userId, orgId: auth.orgId ?? env.ORG_ID }
  next()
}
