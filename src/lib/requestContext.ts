import type { Request } from 'express'
import { requireOrganizationId } from './tenantScope'

declare global {
  namespace Express {
    interface Request {
      tenantOrgId?: string
    }
  }
}

export function getRequestOrganizationId(req: Request): string {
  if (req.tenantOrgId) return req.tenantOrgId
  const orgId = requireOrganizationId(req.auth?.orgId ?? req.member?.organizationId)
  req.tenantOrgId = orgId
  return orgId
}
