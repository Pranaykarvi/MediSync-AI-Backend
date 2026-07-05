import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import * as operationsService from '../../services/operationsService'
import { routeParam } from '../../lib/routeParams'

const router = Router()

router.get(
  '/beds',
  asyncHandler(async (_req, res) => {
    res.json(await operationsService.listBeds())
  })
)

router.patch(
  '/beds/:id',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(await operationsService.updateBed(routeParam(req.params.id), req.body, actorId))
  })
)

router.get(
  '/ot-schedule',
  asyncHandler(async (_req, res) => {
    res.json(await operationsService.listOtSchedule())
  })
)

router.post(
  '/ot-schedule',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.status(201).json(await operationsService.createOtBooking(req.body, actorId))
  })
)

router.patch(
  '/ot-schedule/:id',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(await operationsService.updateOtBooking(routeParam(req.params.id), req.body, actorId))
  })
)

router.get(
  '/pharmacy/inventory',
  asyncHandler(async (_req, res) => {
    res.json(await operationsService.listPharmacyInventory())
  })
)

router.get(
  '/pharmacy',
  asyncHandler(async (_req, res) => {
    res.json(await operationsService.listPharmacyInventory())
  })
)

router.get(
  '/pharmacy/low-stock',
  asyncHandler(async (_req, res) => {
    res.json(await operationsService.getLowStockItems())
  })
)

router.patch(
  '/pharmacy/:id',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(await operationsService.updatePharmacyStock(routeParam(req.params.id), req.body, actorId))
  })
)

export default router
