import { Router } from 'express'
import { store, appendAudit } from '../store'
import { asyncHandler, ApiError } from '../middleware/errorHandler'

const router = Router()

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(store.users)
  })
)

router.post(
  '/invite',
  asyncHandler(async (req, res) => {
    appendAudit({ actor: 'Admin', actionType: 'user.invite', resource: req.body.email, details: req.body.role })
    res.status(201).json({ message: 'Invite sent', email: req.body.email })
  })
)

router.patch(
  '/:id/role',
  asyncHandler(async (req, res) => {
    const idx = (store.users as { id: string }[]).findIndex((u) => u.id === req.params.id)
    if (idx === -1) throw new ApiError(404, 'User not found')
    const updated = { ...(store.users as Record<string, unknown>[])[idx], role: req.body.role }
    ;(store.users as unknown[])[idx] = updated
    appendAudit({ actor: 'Admin', actionType: 'user.role', resource: req.params.id, details: req.body.role })
    res.json(updated)
  })
)

router.patch(
  '/:id/deactivate',
  asyncHandler(async (req, res) => {
    const idx = (store.users as { id: string }[]).findIndex((u) => u.id === req.params.id)
    if (idx === -1) throw new ApiError(404, 'User not found')
    ;(store.users as Record<string, unknown>[])[idx].status = 'inactive'
    appendAudit({ actor: 'Admin', actionType: 'user.deactivate', resource: req.params.id, details: 'Deactivated' })
    res.status(204).send()
  })
)

export default router
