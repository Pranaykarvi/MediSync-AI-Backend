import { Router } from 'express'
import { store, appendAudit } from '../store'
import { asyncHandler, ApiError } from '../middleware/errorHandler'

const router = Router()

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const search = String(req.query.search ?? '').toLowerCase()
    let results = store.patients as { id: string; name: string; abhaId?: string }[]
    if (search) {
      results = results.filter(
        (p) =>
          p.name.toLowerCase().includes(search) ||
          p.id.toLowerCase().includes(search) ||
          p.abhaId?.toLowerCase().includes(search)
      )
    }
    res.json(results)
  })
)

router.get(
  '/abha/:abhaId',
  asyncHandler(async (req, res) => {
    const found = (store.patients as { abhaId?: string }[]).find(
      (p) => p.abhaId === req.params.abhaId
    )
    if (!found) throw new ApiError(404, 'Patient not found')
    res.json(found)
  })
)

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const found = (store.patients as { id: string }[]).find((p) => p.id === req.params.id)
    if (!found) throw new ApiError(404, 'Patient not found')
    res.json(found)
  })
)

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const id = `PAT-${String(Date.now()).slice(-6)}`
    const patient = { id, ...req.body, createdAt: new Date().toISOString() }
    ;(store.patients as unknown[]).push(patient)
    appendAudit({ actor: 'Staff', actionType: 'patient.create', resource: id, details: 'Patient registered' })
    res.status(201).json(patient)
  })
)

router.get(
  '/:id/vitals',
  asyncHandler(async (req, res) => {
    const cases = store.cases as { patientId: string; vitals?: unknown[] }[]
    const match = cases.find((c) => c.patientId === req.params.id)
    res.json(match?.vitals ?? [])
  })
)

router.post(
  '/:id/vitals',
  asyncHandler(async (req, res) => {
    const entry = { ...req.body, recordedAt: new Date().toISOString() }
    const cases = store.cases as { patientId: string; vitals?: unknown[] }[]
    const match = cases.find((c) => c.patientId === req.params.id)
    if (match) {
      match.vitals = [...(match.vitals ?? []), entry]
    }
    appendAudit({ actor: 'Staff', actionType: 'vitals.record', resource: req.params.id, details: 'Vitals recorded' })
    res.status(201).json(entry)
  })
)

export default router
