import { Router } from 'express'
import { store, appendAudit } from '../store'
import { asyncHandler, ApiError } from '../middleware/errorHandler'

const router = Router()

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(store.caseListItems)
  })
)

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const found = (store.cases as { id: string }[]).find((c) => c.id === req.params.id)
    if (!found) throw new ApiError(404, 'Case not found')
    res.json(found)
  })
)

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const id = `CASE-${String(Date.now()).slice(-6)}`
    const payload = req.body as Record<string, unknown>
    const patient = (store.patients as { id: string; name?: string }[]).find(
      (p) => p.id === payload.patientId
    )
    const template = (store.cases as Record<string, unknown>[])[0] ?? {}
    const newCase: Record<string, unknown> = {
      ...template,
      ...payload,
      id,
      status: 'intake',
      pipelineStatus: 'idle',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      patientName: patient?.name ?? payload.patientName ?? 'Unknown',
    }
    ;(store.cases as unknown[]).push(newCase)
    ;(store.caseListItems as unknown[]).unshift({
      id,
      patientId: payload.patientId,
      patientName: newCase.patientName,
      chiefComplaint: payload.chiefComplaint ?? 'New case',
      triageLevel: payload.triageLevel ?? 'yellow',
      status: 'intake',
      pipelineStatus: 'idle',
      createdAt: newCase.createdAt,
      updatedAt: newCase.updatedAt,
      assignedDoctor: payload.assignedDoctor ?? 'Unassigned',
    })
    appendAudit({ actor: 'System', actionType: 'case.create', resource: id, details: 'Case created' })
    res.status(201).json(newCase)
  })
)

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const idx = (store.cases as { id: string }[]).findIndex((c) => c.id === req.params.id)
    if (idx === -1) throw new ApiError(404, 'Case not found')
    const updated = {
      ...(store.cases as Record<string, unknown>[])[idx],
      ...req.body,
      id: req.params.id,
      updatedAt: new Date().toISOString(),
    }
    ;(store.cases as unknown[])[idx] = updated
    const listIdx = (store.caseListItems as { id: string }[]).findIndex((c) => c.id === req.params.id)
    if (listIdx !== -1) {
      ;(store.caseListItems as unknown[])[listIdx] = {
        ...(store.caseListItems as Record<string, unknown>[])[listIdx],
        ...req.body,
        id: req.params.id,
        updatedAt: updated.updatedAt,
      }
    }
    appendAudit({ actor: 'Doctor', actionType: 'case.update', resource: req.params.id, details: 'Case updated' })
    res.json(updated)
  })
)

router.post(
  '/:id/pipeline/trigger',
  asyncHandler(async (req, res) => {
    const idx = (store.cases as { id: string }[]).findIndex((c) => c.id === req.params.id)
    if (idx === -1) throw new ApiError(404, 'Case not found')
    const jobId = `job-${req.params.id}-${Date.now()}`
    store.pipelineJobs[jobId] = { status: 'running', startedAt: new Date().toISOString() }
    const caseRecord = (store.cases as Record<string, unknown>[])[idx]
    caseRecord.pipelineStatus = 'running'
    caseRecord.status = 'processing'
    caseRecord.updatedAt = new Date().toISOString()

    setTimeout(() => {
      caseRecord.pipelineStatus = 'complete'
      caseRecord.status = 'review'
      store.pipelineJobs[jobId] = { status: 'complete', startedAt: store.pipelineJobs[jobId].startedAt }
      const listIdx = (store.caseListItems as { id: string }[]).findIndex((c) => c.id === req.params.id)
      if (listIdx !== -1) {
        ;(store.caseListItems as Record<string, unknown>[])[listIdx].pipelineStatus = 'complete'
        ;(store.caseListItems as Record<string, unknown>[])[listIdx].status = 'review'
      }
    }, 2500)

    appendAudit({ actor: 'System', actionType: 'pipeline.trigger', resource: req.params.id, details: jobId })
    res.json({ jobId })
  })
)

router.get(
  '/:id/pipeline/status',
  asyncHandler(async (req, res) => {
    const found = (store.cases as { id: string; pipelineStatus?: string }[]).find(
      (c) => c.id === req.params.id
    )
    if (!found) throw new ApiError(404, 'Case not found')
    res.json({ status: found.pipelineStatus ?? 'idle' })
  })
)

router.get(
  '/:id/agents/status',
  asyncHandler(async (req, res) => {
    const found = (store.cases as { id: string; agentOutputs?: unknown[] }[]).find(
      (c) => c.id === req.params.id
    )
    if (!found) throw new ApiError(404, 'Case not found')
    res.json(found.agentOutputs ?? [])
  })
)

router.post(
  '/:id/agents/:agentId/retrigger',
  asyncHandler(async (req, res) => {
    appendAudit({
      actor: 'Doctor',
      actionType: 'agent.retrigger',
      resource: req.params.id,
      details: req.params.agentId,
    })
    res.status(204).send()
  })
)

export default router
