import type { RequestHandler } from 'express'
import { apiPathToAppRoute, canAccessRoute, type AppRoute } from '../lib/permissions'
import type { OrgRole } from '../types/org'

export function requireApiRouteAccess(appRoute?: AppRoute): RequestHandler {
  return (req, res, next) => {
    const role = req.member?.role as OrgRole | undefined
    if (!role) {
      res.status(403).json({
        error: 'Forbidden',
        message: 'No organization membership found for this account',
        code: 'NO_MEMBERSHIP',
      })
      return
    }

    const route = appRoute ?? apiPathToAppRoute(req.originalUrl)
    if (!canAccessRoute(role, route)) {
      res.status(403).json({
        error: 'Forbidden',
        message: 'Insufficient permissions for this action',
        code: 'INSUFFICIENT_ROLE',
        route,
        role,
      })
      return
    }

    next()
  }
}
