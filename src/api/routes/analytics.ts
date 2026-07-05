import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import * as analyticsService from '../../services/analyticsService'

const router = Router()

router.get(
  '/summary',
  asyncHandler(async (_req, res) => {
    res.json(await analyticsService.getAnalyticsSummary())
  })
)

router.get(
  '/accuracy',
  asyncHandler(async (_req, res) => {
    res.json(await analyticsService.getDiagnosticAccuracy())
  })
)

router.get(
  '/calibration',
  asyncHandler(async (_req, res) => {
    res.json(await analyticsService.getConfidenceCalibration())
  })
)

router.get(
  '/case-volume',
  asyncHandler(async (_req, res) => {
    res.json(await analyticsService.getCaseVolume())
  })
)

router.get(
  '/volume',
  asyncHandler(async (_req, res) => {
    res.json(await analyticsService.getCaseVolume())
  })
)

router.get(
  '/conditions',
  asyncHandler(async (_req, res) => {
    res.json(await analyticsService.getTopConditions())
  })
)

router.get(
  '/agent-disagreement',
  asyncHandler(async (_req, res) => {
    res.json(await analyticsService.getAgentDisagreement())
  })
)

router.get(
  '/override-analysis',
  asyncHandler(async (_req, res) => {
    res.json(await analyticsService.getOverrideAnalysis())
  })
)

export default router
