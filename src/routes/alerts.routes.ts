import { Router } from 'express'
import { store, appendAudit } from '../store'
import { asyncHandler, ApiError } from '../middleware/errorHandler'

const router = Router()

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const severity = req.query.severity as string | undefined
    let results = store.alerts as { severity: string }[]
    if (severity && severity !== 'all') {
      results = results.filter((a) => a.severity === severity)
    }
    res.json(results)
  })
)

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const idx = (store.alerts as { id: string }[]).findIndex((a) => a.id === req.params.id)
    if (idx === -1) throw new ApiError(404, 'Alert not found')
    const updated = {
      ...(store.alerts as Record<string, unknown>[])[idx],
      ...req.body,
      id: req.params.id,
    }
    ;(store.alerts as unknown[])[idx] = updated
    appendAudit({ actor: 'Doctor', actionType: 'alert.update', resource: req.params.id, details: String(req.body.status) })
    res.json(updated)
  })
)

export default router
