import { Router } from 'express'
import { store, appendAudit } from '../store'
import { asyncHandler } from '../middleware/errorHandler'

const router = Router()

router.get(
  '/dashboard',
  asyncHandler(async (_req, res) => {
    res.json(store.communityHealth)
  })
)

router.get(
  '/patients',
  asyncHandler(async (_req, res) => {
    res.json(store.communityHealth.patients)
  })
)

router.get(
  '/visits',
  asyncHandler(async (_req, res) => {
    res.json(store.communityHealth.homeVisits)
  })
)

router.post(
  '/visits',
  asyncHandler(async (req, res) => {
    const visit = { id: `HV-${Date.now()}`, ...req.body, status: 'scheduled' }
    store.communityHealth.homeVisits.unshift(visit)
    appendAudit({ actor: 'ASHA', actionType: 'visit.schedule', resource: visit.id as string, details: 'Home visit scheduled' })
    res.status(201).json(visit)
  })
)

router.get(
  '/referrals',
  asyncHandler(async (_req, res) => {
    res.json(store.communityHealth.referrals)
  })
)

router.post(
  '/referrals',
  asyncHandler(async (req, res) => {
    const referral = {
      id: `REF-${Date.now()}`,
      ...req.body,
      status: 'pending',
      createdAt: new Date().toISOString(),
    }
    store.communityHealth.referrals.unshift(referral)
    appendAudit({ actor: 'ASHA', actionType: 'referral.create', resource: referral.id as string, details: 'Referral created' })
    res.status(201).json(referral)
  })
)

router.post(
  '/vitals',
  asyncHandler(async (req, res) => {
    appendAudit({ actor: 'ASHA', actionType: 'vitals.capture', resource: req.body.patientId, details: 'Community vitals captured' })
    res.status(201).json({ ...req.body, recordedAt: new Date().toISOString() })
  })
)

export default router
