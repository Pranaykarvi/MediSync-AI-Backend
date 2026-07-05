import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import * as prescriptionService from '../../services/prescriptionService'
import { routeParam } from '../../lib/routeParams'

const router = Router()

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const prescriptions = await prescriptionService.listPrescriptions({
      patientId: req.query.patientId as string | undefined,
      status: req.query.status as string | undefined,
    })
    res.json(prescriptions)
  })
)

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const prescription = await prescriptionService.getPrescription(routeParam(req.params.id))
    res.json(prescription)
  })
)

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const created = await prescriptionService.createPrescription(req.body, actorId)
    res.status(201).json(created)
  })
)

export default router
