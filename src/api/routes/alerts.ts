import { Router } from 'express'
import { z } from 'zod'
import { asyncHandler } from '../../middleware/errorHandler'
import { validateBody } from '../../middleware/validate'
import * as alertService from '../../services/alertService'
import type { AlertStatus } from '../../types/alert'
import { routeParam } from '../../lib/routeParams'

const router = Router()

const statusSchema = z.object({
  status: z.enum(['reviewed', 'escalated', 'dismissed', 'active']),
  note: z.string().max(500).optional(),
})

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const severity = req.query.severity as string | undefined
    const status = req.query.status as string | undefined
    const alerts = await alertService.listAlerts({
      severity: severity && severity !== 'all' ? severity : undefined,
      status,
      organizationId: req.tenantOrgId,
    })
    res.json(alerts)
  })
)

router.get(
  '/unread-count',
  asyncHandler(async (req, res) => {
    const count = await alertService.getUnreadCriticalCount(req.tenantOrgId)
    res.json({ count })
  })
)

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await alertService.getAlert(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.put(
  '/:id',
  validateBody(statusSchema),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(
      await alertService.updateAlertStatus(
        routeParam(req.params.id),
        req.body.status as AlertStatus,
        actorId,
        req.tenantOrgId,
        typeof req.body.note === 'string' ? req.body.note : undefined
      )
    )
  })
)

router.patch(
  '/:id/status',
  validateBody(statusSchema),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(
      await alertService.updateAlertStatus(
        routeParam(req.params.id),
        req.body.status as AlertStatus,
        actorId,
        req.tenantOrgId,
        typeof req.body.note === 'string' ? req.body.note : undefined
      )
    )
  })
)

export default router
