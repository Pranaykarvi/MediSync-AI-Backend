import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import { requireRole } from '../../middleware/orgAuth'
import * as operationsService from '../../services/operationsService'
import { routeParam } from '../../lib/routeParams'

const router = Router()

const requireOperationsRead = requireRole('hospital_admin', 'doctor', 'nurse')

router.get(
  '/beds',
  requireOperationsRead,
  asyncHandler(async (req, res) => {
    res.json(await operationsService.listBeds(req.tenantOrgId))
  })
)

router.patch(
  '/beds/:id',
  requireRole('hospital_admin', 'nurse', 'front_desk'),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(
      await operationsService.updateBed(routeParam(req.params.id), req.body, actorId, req.tenantOrgId)
    )
  })
)

router.get(
  '/ot-schedule',
  requireOperationsRead,
  asyncHandler(async (req, res) => {
    res.json(await operationsService.listOtSchedule(req.tenantOrgId))
  })
)

router.post(
  '/ot-schedule',
  requireRole('hospital_admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.status(201).json(await operationsService.createOtBooking(req.body, actorId, req.tenantOrgId))
  })
)

router.patch(
  '/ot-schedule/:id',
  requireRole('hospital_admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(
      await operationsService.updateOtBooking(routeParam(req.params.id), req.body, actorId, req.tenantOrgId)
    )
  })
)

router.get(
  '/pharmacy/inventory',
  requireOperationsRead,
  asyncHandler(async (req, res) => {
    res.json(await operationsService.listPharmacyInventory(req.tenantOrgId))
  })
)

router.get(
  '/pharmacy',
  requireOperationsRead,
  asyncHandler(async (req, res) => {
    res.json(await operationsService.listPharmacyInventory(req.tenantOrgId))
  })
)

router.get(
  '/pharmacy/low-stock',
  requireOperationsRead,
  asyncHandler(async (req, res) => {
    res.json(await operationsService.getLowStockItems(req.tenantOrgId))
  })
)

router.patch(
  '/pharmacy/:id',
  requireRole('hospital_admin', 'nurse'),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(
      await operationsService.updatePharmacyStock(routeParam(req.params.id), req.body, actorId, req.tenantOrgId)
    )
  })
)

export default router
