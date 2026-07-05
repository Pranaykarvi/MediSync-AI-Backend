import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import * as telemedicineService from '../../services/telemedicineService'
import { routeParam } from '../../lib/routeParams'

const router = Router()

router.get(
  '/sessions',
  asyncHandler(async (_req, res) => {
    res.json(await telemedicineService.listSessions())
  })
)

router.post(
  '/sessions',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const session = await telemedicineService.createSession(req.body, actorId)
    res.status(201).json(session)
  })
)

router.get(
  '/sessions/:id',
  asyncHandler(async (req, res) => {
    res.json(await telemedicineService.getSession(routeParam(req.params.id)))
  })
)

router.patch(
  '/sessions/:id',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(await telemedicineService.updateSession(routeParam(req.params.id), req.body, actorId))
  })
)

router.get(
  '/specialists',
  asyncHandler(async (_req, res) => {
    res.json(await telemedicineService.listSpecialists())
  })
)

export default router
