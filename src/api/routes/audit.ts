import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import { requireRole } from '../../middleware/orgAuth'
import * as auditService from '../../services/auditService'
import type { AuditQuery } from '../../types/api'

const router = Router()

router.get(
  '/',
  requireRole('hospital_admin'),
  asyncHandler(async (req, res) => {
    const filters: AuditQuery = {
      actor: req.query.actor as string | undefined,
      action: req.query.action as string | undefined,
      from: req.query.from as string | undefined,
      to: req.query.to as string | undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      offset: req.query.offset ? Number(req.query.offset) : undefined,
    }
    const entries = await auditService.listAudit(filters, req.tenantOrgId)
    res.json(entries)
  })
)

export default router
