import { Router } from 'express'
import { store } from '../store'
import { asyncHandler } from '../middleware/errorHandler'

const router = Router()

router.get('/beds', asyncHandler(async (_req, res) => {
  res.json(store.operations.beds)
}))

router.get('/ot-schedule', asyncHandler(async (_req, res) => {
  res.json(store.operations.otSchedule)
}))

router.get('/schedule', asyncHandler(async (_req, res) => {
  res.json(store.operations.otSchedule)
}))

router.get('/pharmacy/inventory', asyncHandler(async (_req, res) => {
  res.json(store.operations.pharmacy)
}))

export default router
