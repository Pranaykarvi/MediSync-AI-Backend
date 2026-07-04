import { Router } from 'express'
import { store, appendAudit } from '../store'
import { asyncHandler, ApiError } from '../middleware/errorHandler'

const router = Router()

router.get(
  '/',
  asyncHandler(async (req, res) => {
    let results = store.prescriptions as { patientId?: string; status?: string }[]
    if (req.query.patientId) {
      results = results.filter((p) => p.patientId === req.query.patientId)
    }
    if (req.query.status) {
      results = results.filter((p) => p.status === req.query.status)
    }
    res.json(results)
  })
)

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const found = (store.prescriptions as { id: string }[]).find((p) => p.id === req.params.id)
    if (!found) throw new ApiError(404, 'Prescription not found')
    res.json(found)
  })
)

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const patient = (store.patients as { id: string; name: string }[]).find(
      (p) => p.id === body.patientId
    )
    const rx = {
      id: `RX-${Date.now()}`,
      ...body,
      patientName: patient?.name ?? 'Patient',
      issuedAt: new Date().toISOString(),
      validUntil: new Date(Date.now() + 30 * 86400000).toISOString(),
      status: 'active',
      qrCodeData: `QR-RX-${Date.now()}`,
    }
    ;(store.prescriptions as unknown[]).unshift(rx)
    appendAudit({ actor: 'Doctor', actionType: 'prescription.create', resource: rx.id as string, details: 'Prescription issued' })
    res.status(201).json(rx)
  })
)

export default router
