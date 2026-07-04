import { Router } from 'express'
import { store, appendAudit } from '../store'
import { asyncHandler, ApiError } from '../middleware/errorHandler'

const router = Router()

router.get(
  '/sessions',
  asyncHandler(async (_req, res) => {
    res.json(store.telemedicine)
  })
)

router.post(
  '/sessions',
  asyncHandler(async (req, res) => {
    const session = {
      id: `TELE-${Date.now()}`,
      ...req.body,
      scheduledAt: req.body.scheduledAt ?? new Date().toISOString(),
      status: req.body.status ?? 'scheduled',
    }
    ;(store.telemedicine as unknown[]).unshift(session)
    appendAudit({ actor: 'Doctor', actionType: 'telemedicine.create', resource: session.id as string, details: 'Session scheduled' })
    res.status(201).json(session)
  })
)

router.get(
  '/sessions/:id',
  asyncHandler(async (req, res) => {
    const found = (store.telemedicine as { id: string }[]).find((s) => s.id === req.params.id)
    if (!found) throw new ApiError(404, 'Session not found')
    res.json(found)
  })
)

export default router
