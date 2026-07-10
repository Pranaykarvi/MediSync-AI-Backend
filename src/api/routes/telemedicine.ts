import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import * as telemedicineService from '../../services/telemedicineService'
import { routeParam } from '../../lib/routeParams'

const router = Router()

router.get(
  '/sessions',
  asyncHandler(async (req, res) => {
    res.json(await telemedicineService.listSessions(req.tenantOrgId))
  })
)

router.post(
  '/sessions',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const session = await telemedicineService.createSession(
      { ...req.body, organizationId: req.tenantOrgId },
      actorId
    )
    res.status(201).json(session)
  })
)

router.get(
  '/sessions/:id',
  asyncHandler(async (req, res) => {
    res.json(await telemedicineService.getSession(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.patch(
  '/sessions/:id',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(
      await telemedicineService.updateSession(
        routeParam(req.params.id),
        req.body,
        actorId,
        req.tenantOrgId
      )
    )
  })
)

router.get(
  '/specialists',
  asyncHandler(async (req, res) => {
    res.json(await telemedicineService.listSpecialists(req.tenantOrgId))
  })
)

export default router
