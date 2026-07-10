import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import { requireClerkAuthForPlatform, requirePlatformAdmin } from '../../middleware/orgAuth'
import { routeParam } from '../../lib/routeParams'
import * as demoRequestService from '../../services/demoRequestService'
import * as provisioningService from '../../services/provisioningService'
import * as platformAuditService from '../../services/platformAuditService'
import { repository } from '../../db/repository'

const router = Router()

router.use(requireClerkAuthForPlatform)
router.use(requirePlatformAdmin)

router.get(
  '/demo-requests',
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined
    res.json(await demoRequestService.listDemoRequests(status))
  })
)

router.patch(
  '/demo-requests/:id/approve',
  asyncHandler(async (req, res) => {
    const actorClerkId = req.auth!.userId
    const result = await provisioningService.approveDemoRequest({
      demoRequestId: routeParam(req.params.id),
      actorClerkId,
    })
    res.json(result)
  })
)

router.patch(
  '/demo-requests/:id/reject',
  asyncHandler(async (req, res) => {
    const actorClerkId = req.auth!.userId
    await provisioningService.rejectDemoRequest({
      demoRequestId: routeParam(req.params.id),
      actorClerkId,
      reason: req.body?.reason,
    })
    res.json({ message: 'Demo request rejected' })
  })
)

router.get(
  '/organizations',
  asyncHandler(async (_req, res) => {
    const orgs = await repository.listOrganizations()
    const withCounts = await Promise.all(
      orgs.map(async (org) => {
        const o = org as Record<string, unknown>
        const memberCount = await repository.countOrganizationMembers(String(o.id))
        return { ...o, memberCount }
      })
    )
    res.json(withCounts)
  })
)

router.patch(
  '/organizations/:id',
  asyncHandler(async (req, res) => {
    const actorClerkId = req.auth!.userId
    const id = routeParam(req.params.id)
    const updated = await repository.updateOrganization(id, {
      tier: req.body.tier,
      subscriptionPlan: req.body.subscriptionPlan,
      isActive: req.body.isActive,
      name: req.body.name,
    })
    if (!updated) {
      res.status(404).json({ error: 'Organization not found' })
      return
    }
    await platformAuditService.logPlatform({
      actorClerkId,
      actionType: 'organization_provisioned',
      targetOrganizationId: id,
      description: 'Organization settings updated',
      metadata: req.body,
    })
    res.json(updated)
  })
)

router.get(
  '/audit',
  asyncHandler(async (req, res) => {
    const limit = req.query.limit ? Number(req.query.limit) : 100
    const offset = req.query.offset ? Number(req.query.offset) : 0
    res.json(await platformAuditService.listPlatformAudit({ limit, offset }))
  })
)

export default router
