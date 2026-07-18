import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import { requireRole } from '../../middleware/orgAuth'
import * as researchService from '../../services/researchService'
import { routeParam } from '../../lib/routeParams'

const router = Router()

router.get(
  '/exports',
  asyncHandler(async (req, res) => {
    res.json(await researchService.listExports(req.tenantOrgId))
  })
)

router.post(
  '/exports',
  requireRole('hospital_admin'),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const created = await researchService.createExport(req.body, actorId, req.tenantOrgId)
    res.status(201).json(created)
  })
)

router.get(
  '/exports/:id',
  asyncHandler(async (req, res) => {
    res.json(await researchService.getExport(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.get(
  '/exports/:id/download',
  asyncHandler(async (req, res) => {
    const { filename, csv } = await researchService.getExportCsv(
      routeParam(req.params.id),
      req.tenantOrgId
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.send(csv)
  })
)

export default router
