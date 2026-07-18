import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import { requireRole } from '../../middleware/orgAuth'
import * as communityHealthService from '../../services/communityHealthService'

const router = Router()

const requireCommunityHealthWrite = requireRole('community_health_worker', 'hospital_admin')

router.get(
  '/dashboard',
  asyncHandler(async (req, res) => {
    res.json(await communityHealthService.getDashboard(req.tenantOrgId))
  })
)

router.post(
  '/visits',
  requireCommunityHealthWrite,
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const visit = await communityHealthService.scheduleVisit(req.body, actorId, req.tenantOrgId)
    res.status(201).json(visit)
  })
)

router.post(
  '/referrals',
  requireCommunityHealthWrite,
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const referral = await communityHealthService.createReferral(req.body, actorId, req.tenantOrgId)
    res.status(201).json(referral)
  })
)

const completeVisitHandler = async (
  req: import('express').Request,
  res: import('express').Response
) => {
  const actorId = req.auth?.userId ?? 'system'
  const visit = await communityHealthService.completeVisit(
    String(req.params.id),
    req.body ?? {},
    actorId,
    req.tenantOrgId
  )
  res.json(visit)
}

router.post('/visits/:id/complete', requireCommunityHealthWrite, asyncHandler(completeVisitHandler))
// PATCH alias — the existing frontend client calls PATCH
router.patch('/visits/:id/complete', requireCommunityHealthWrite, asyncHandler(completeVisitHandler))

router.post(
  '/vitals',
  requireCommunityHealthWrite,
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const vitals = await communityHealthService.captureVitals(req.body, actorId, req.tenantOrgId)
    res.status(201).json(vitals)
  })
)

export default router
