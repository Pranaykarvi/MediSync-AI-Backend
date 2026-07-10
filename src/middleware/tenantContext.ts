import type { RequestHandler } from 'express'
import { getRequestOrganizationId } from '../lib/requestContext'

/** Attach validated tenant org ID to every authenticated request. */
export const attachTenantContext: RequestHandler = (req, _res, next) => {
  try {
    req.tenantOrgId = getRequestOrganizationId(req)
    next()
  } catch (error) {
    next(error)
  }
}
