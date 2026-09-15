import { Router } from 'express'
import { z } from 'zod'
import { asyncHandler, AppError } from '../../middleware/errorHandler'
import { requireHospitalAdmin } from '../../middleware/orgAuth'
import { routeParam } from '../../lib/routeParams'
import { repository } from '../../db/repository'
import * as provisioningService from '../../services/provisioningService'
import * as platformAuditService from '../../services/platformAuditService'
import { getThresholdConfig, setTargetFlagRate } from '../../services/crdlThresholdService'
import type { OrganizationMember } from '../../types/org'

const router = Router()

router.use(requireHospitalAdmin)

const inviteSchema = z.object({
  email: z.string().email().transform((v) => v.trim().toLowerCase()),
  role: z.enum(['doctor', 'nurse', 'front_desk', 'community_health_worker']),
  name: z.string().max(120).optional(),
})

function isOrgMember(value: unknown): value is OrganizationMember {
  return typeof value === 'object' && value !== null && 'organizationId' in value
}

router.get(
  '/members',
  asyncHandler(async (req, res) => {
    const orgId = req.member!.organizationId
    const members = await repository.listOrganizationMembers(orgId)
    res.json(members)
  })
)

router.post(
  '/members',
  asyncHandler(async (req, res) => {
    const parsed = inviteSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() })
      return
    }

    const orgId = req.member!.organizationId
    const result = await provisioningService.createInvitedMember({
      email: parsed.data.email,
      role: parsed.data.role,
      name: parsed.data.name,
      organizationId: orgId,
      invitedByClerkId: req.auth!.userId,
    })

    res.status(201).json(result)
  })
)

router.patch(
  '/members/:id',
  asyncHandler(async (req, res) => {
    const orgId = req.member!.organizationId
    const memberId = routeParam(req.params.id)
    const memberRaw = await repository.getOrganizationMemberById(memberId)
    if (!isOrgMember(memberRaw) || memberRaw.organizationId !== orgId) {
      throw new AppError(404, 'Member not found')
    }

    const updates: Record<string, unknown> = {}
    if (req.body.role) {
      if (req.body.role === 'hospital_admin' && memberRaw.role !== 'hospital_admin') {
        throw new AppError(400, 'Cannot promote to hospital_admin via this endpoint')
      }
      updates.role = req.body.role
    }
    if (req.body.status === 'disabled') {
      updates.status = 'disabled'
    } else if (req.body.status === 'active') {
      updates.status = 'active'
    }
    if (typeof req.body.specialization === 'string') {
      updates.specialization = req.body.specialization.trim() || null
    }

    const updated = await repository.updateOrganizationMember(memberId, updates)
    if (!updated) {
      throw new AppError(404, 'Member not found')
    }

    const actionType =
      req.body.status === 'disabled' ? 'member_disabled' : 'member_role_changed'

    await platformAuditService.logPlatform({
      actorClerkId: req.auth!.userId,
      actionType,
      targetOrganizationId: orgId,
      metadata: { memberId, ...req.body },
    })

    res.json(updated)
  })
)

router.post(
  '/members/:id/resend-invite',
  asyncHandler(async (req, res) => {
    const orgId = req.member!.organizationId
    await provisioningService.resendMemberInvite({
      memberId: routeParam(req.params.id),
      actorClerkId: req.auth!.userId,
      organizationId: orgId,
    })
    res.json({ message: 'Invite resent' })
  })
)

// ── CRDL adaptive RDS debate threshold ──────────────────────────────────────
// Org is taken from the authenticated member (req.member), not a URL param, per
// this repo's tenant-isolation model. Both routes are hospital_admin-only (the
// whole org router is gated by requireHospitalAdmin above).

const targetFlagRateSchema = z.object({
  targetFlagRate: z.number().min(0.01).max(0.5),
})

// GET /api/v1/org/crdl-threshold — current threshold config for the admin card.
router.get(
  '/crdl-threshold',
  asyncHandler(async (req, res) => {
    const orgId = req.member!.organizationId
    const config = await getThresholdConfig(orgId)
    if (!config) {
      throw new AppError(404, 'Organisation not found')
    }
    res.json(config)
  })
)

// PATCH /api/v1/org/crdl-threshold — set custom target flag rate (Enterprise);
// recalibrates immediately and returns the updated config.
router.patch(
  '/crdl-threshold',
  asyncHandler(async (req, res) => {
    const parsed = targetFlagRateSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({
        error: 'targetFlagRate must be a number between 0.01 and 0.50',
        details: parsed.error.flatten(),
      })
      return
    }

    const orgId = req.member!.organizationId
    await setTargetFlagRate(orgId, parsed.data.targetFlagRate)
    const config = await getThresholdConfig(orgId)
    res.json(config)
  })
)

export default router
