import { Router } from 'express'
import { store } from '../store'
import { asyncHandler } from '../middleware/errorHandler'

const router = Router()

router.get(
  '/',
  asyncHandler(async (req, res) => {
    let results = [...(store.audit as { actor: string; actionType: string; timestamp: string }[])]
    const actor = req.query.actor as string | undefined
    const action = req.query.action as string | undefined
    const from = req.query.from as string | undefined
    const to = req.query.to as string | undefined

    if (actor) {
      const q = actor.toLowerCase()
      results = results.filter((e) => e.actor.toLowerCase().includes(q))
    }
    if (action) {
      const q = action.toLowerCase()
      results = results.filter((e) => e.actionType.toLowerCase().includes(q))
    }
    if (from) results = results.filter((e) => e.timestamp >= from)
    if (to) results = results.filter((e) => e.timestamp <= to)

    results.sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    res.json(results)
  })
)

export default router
