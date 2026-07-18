import { Router } from 'express'
import { z } from 'zod'
import { asyncHandler } from '../../middleware/errorHandler'
import { validateBody } from '../../middleware/validate'
import { requireRole } from '../../middleware/orgAuth'
import * as receptionService from '../../services/receptionService'
import { routeParam } from '../../lib/routeParams'

const router = Router()

const requireReceptionAccess = requireRole('hospital_admin', 'front_desk', 'nurse')

router.get(
  '/queue',
  requireReceptionAccess,
  asyncHandler(async (req, res) => {
    res.json(await receptionService.listActiveQueue(req.tenantOrgId))
  })
)

router.get(
  '/queue/history',
  requireRole('hospital_admin', 'front_desk'),
  asyncHandler(async (req, res) => {
    res.json(
      await receptionService.listQueueHistory(req.tenantOrgId, {
        date: typeof req.query.date === 'string' ? req.query.date : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
        offset: req.query.offset ? Number(req.query.offset) : undefined,
      })
    )
  })
)

router.get(
  '/queue/:id',
  requireRole('hospital_admin', 'front_desk', 'nurse', 'doctor'),
  asyncHandler(async (req, res) => {
    res.json(await receptionService.getQueueEntry(routeParam(req.params.id), req.tenantOrgId))
  })
)

const assignSchema = z.object({
  doctorId: z.string().min(1),
  doctorName: z.string().min(1),
})

router.patch(
  '/queue/:id/assign',
  requireRole('hospital_admin', 'front_desk'),
  validateBody(assignSchema),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(
      await receptionService.assignDoctorToQueueEntry(
        routeParam(req.params.id),
        req.body.doctorId,
        req.body.doctorName,
        actorId,
        req.tenantOrgId
      )
    )
  })
)

const updateSchema = z.object({
  urgencyLevel: z.enum(['routine', 'urgent', 'critical']).optional(),
  urgencyReason: z.string().max(300).optional(),
  status: z.literal('completed').optional(),
})

router.patch(
  '/queue/:id',
  requireRole('hospital_admin', 'front_desk'),
  validateBody(updateSchema),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(
      await receptionService.updateQueueEntry(
        routeParam(req.params.id),
        req.body,
        actorId,
        req.tenantOrgId
      )
    )
  })
)

export default router
