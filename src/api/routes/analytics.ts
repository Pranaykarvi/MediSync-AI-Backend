import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import { requireRole } from '../../middleware/orgAuth'
import * as analyticsService from '../../services/analyticsService'

const router = Router()

router.use(requireRole('doctor', 'hospital_admin', 'nurse'))

router.get(
  '/summary',
  asyncHandler(async (req, res) => {
    res.json(await analyticsService.getAnalyticsSummary(req.tenantOrgId))
  })
)

router.get(
  '/accuracy',
  asyncHandler(async (req, res) => {
    res.json(await analyticsService.getDiagnosticAccuracy(req.tenantOrgId))
  })
)

router.get(
  '/calibration',
  asyncHandler(async (req, res) => {
    res.json(await analyticsService.getConfidenceCalibration(req.tenantOrgId))
  })
)

router.get(
  '/case-volume',
  asyncHandler(async (req, res) => {
    res.json(await analyticsService.getCaseVolume(req.tenantOrgId))
  })
)

router.get(
  '/volume',
  asyncHandler(async (req, res) => {
    res.json(await analyticsService.getCaseVolume(req.tenantOrgId))
  })
)

router.get(
  '/conditions',
  asyncHandler(async (req, res) => {
    res.json(await analyticsService.getTopConditions(req.tenantOrgId))
  })
)

router.get(
  '/agent-disagreement',
  asyncHandler(async (req, res) => {
    res.json(await analyticsService.getAgentDisagreement(req.tenantOrgId))
  })
)

router.get(
  '/override-analysis',
  asyncHandler(async (req, res) => {
    res.json(await analyticsService.getOverrideAnalysis(req.tenantOrgId))
  })
)

export default router
