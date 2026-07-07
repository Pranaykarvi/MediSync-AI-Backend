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
})

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const severity = req.query.severity as string | undefined
    const status = req.query.status as string | undefined
    const orgId = req.auth?.orgId
    const alerts = await alertService.listAlerts({
      severity: severity && severity !== 'all' ? severity : undefined,
      status,
      ...(orgId ? { organizationId: orgId } : {}),
    })
    res.json(alerts)
  })
)

router.get(
  '/unread-count',
  asyncHandler(async (_req, res) => {
    const count = await alertService.getUnreadCriticalCount()
    res.json({ count })
  })
)

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await alertService.getAlert(routeParam(req.params.id)))
  })
)

router.put(
  '/:id',
  validateBody(statusSchema),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(await alertService.updateAlertStatus(routeParam(req.params.id), req.body.status as AlertStatus, actorId))
  })
)

router.patch(
  '/:id/status',
  validateBody(statusSchema),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(await alertService.updateAlertStatus(routeParam(req.params.id), req.body.status as AlertStatus, actorId))
  })
)

export default router
