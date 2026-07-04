import { Router } from 'express'
import { store, appendAudit } from '../store'
import { asyncHandler } from '../middleware/errorHandler'

const router = Router()

router.get(
  '/exports',
  asyncHandler(async (_req, res) => {
    res.json(store.researchExports)
  })
)

router.post(
  '/exports',
  asyncHandler(async (req, res) => {
    const exportJob = {
      id: `EXP-${Date.now()}`,
      ...req.body,
      status: 'processing',
      createdAt: new Date().toISOString(),
      records: null,
    }
    ;(store.researchExports as unknown[]).unshift(exportJob)

    setTimeout(() => {
      exportJob.status = 'ready'
      ;(exportJob as { records: number }).records = Math.floor(Math.random() * 5000) + 500
    }, 3000)

    appendAudit({ actor: 'Researcher', actionType: 'research.export', resource: exportJob.id as string, details: 'Export requested' })
    res.status(202).json(exportJob)
  })
)

router.get(
  '/exports/:id',
  asyncHandler(async (req, res) => {
    const found = (store.researchExports as { id: string }[]).find((e) => e.id === req.params.id)
    res.json(found ?? { id: req.params.id, status: 'processing' })
  })
)

export default router
