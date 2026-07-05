import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import * as communityHealthService from '../../services/communityHealthService'

const router = Router()

router.get(
  '/dashboard',
  asyncHandler(async (_req, res) => {
    res.json(await communityHealthService.getDashboard())
  })
)

router.post(
  '/visits',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const visit = await communityHealthService.scheduleVisit(req.body, actorId)
    res.status(201).json(visit)
  })
)

router.post(
  '/referrals',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const referral = await communityHealthService.createReferral(req.body, actorId)
    res.status(201).json(referral)
  })
)

router.post(
  '/vitals',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const vitals = await communityHealthService.captureVitals(req.body, actorId)
    res.status(201).json(vitals)
  })
)

export default router
