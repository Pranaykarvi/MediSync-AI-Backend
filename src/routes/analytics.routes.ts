import { Router } from 'express'
import { store } from '../store'
import { asyncHandler } from '../middleware/errorHandler'

const router = Router()

router.get('/accuracy', asyncHandler(async (_req, res) => {
  res.json(store.analytics.accuracy)
}))

router.get('/calibration', asyncHandler(async (_req, res) => {
  res.json(store.analytics.calibration)
}))

router.get('/agent-disagreement', asyncHandler(async (_req, res) => {
  res.json(store.analytics.agentDisagreement)
}))

router.get('/case-volume', asyncHandler(async (_req, res) => {
  res.json(store.analytics.caseVolume)
}))

router.get('/conditions', asyncHandler(async (_req, res) => {
  res.json(store.analytics.conditions)
}))

router.get('/summary', asyncHandler(async (_req, res) => {
  res.json(store.analytics.summary)
}))

export default router
