import { Router } from 'express'
import { z } from 'zod'
import multer from 'multer'
import { asyncHandler } from '../../middleware/errorHandler'
import { validateBody } from '../../middleware/validate'
import * as caseService from '../../services/caseService'
import type { CaseFilters } from '../../db/repository'
import { routeParam } from '../../lib/routeParams'
import { pipelineLimiter, pipelineOrgLimiter, uploadLimiter } from '../../middleware/rateLimiter'
import { requireRole } from '../../middleware/orgAuth'
import type { OverrideReasonCode } from '../../types/case'

const router = Router()

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/heic',
      'image/heif',
      'text/plain',
      'text/markdown',
      'application/octet-stream', // some browsers send this for .md
    ]
    const name = (file.originalname || '').toLowerCase()
    const byExt = /\.(pdf|jpe?g|png|heic|heif|txt|md)$/i.test(name)
    if (allowed.includes(file.mimetype) || byExt) {
      cb(null, true)
    } else {
      cb(new Error('Invalid file type. Allowed: PDF, JPG, PNG, HEIC, TXT, MD'))
    }
  },
})

const createCaseSchema = z.object({
  patientId: z.string().min(1).optional(),
  patientName: z.string().min(1).optional(),
  patientAge: z.union([z.number(), z.string()]).optional(),
  patientGender: z.string().optional(),
  patientContact: z.string().optional(),
  patientAbhaId: z.string().optional(),
  patientDistrict: z.string().optional(),
  patientState: z.string().optional(),
  patientLanguage: z.string().optional(),
  chiefComplaint: z.string().min(5).max(2000),
  clinicalNotes: z.string().optional(),
  language: z.string().default('en-IN'),
  department: z.string().optional(),
  triageLevel: z.enum(['green', 'yellow', 'orange', 'red']).default('yellow'),
  symptoms: z.array(z.string()).optional(),
  // Wizard sends a single vitals object; older clients may send an array
  vitals: z.union([z.array(z.record(z.unknown())), z.record(z.unknown())]).optional(),
  labResults: z.array(z.record(z.unknown())).optional(),
  medications: z.array(z.union([z.string(), z.record(z.unknown())])).optional(),
  status: z.string().optional(),
})

const diagnosisDecisionSchema = z.object({
  decision: z.enum(['accepted', 'rejected', 'modified']),
  doctorNote: z.string().optional(),
  modifiedDiagnosis: z.string().optional(),
  overrideReasonCode: z
    .enum(['missing_history', 'lab_disagreement', 'local_prevalence', 'imaging_conflict', 'clinical_mismatch', 'other'])
    .optional(),
  overrideReasonNote: z.string().max(500).optional(),
})

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const filters: CaseFilters = {
      status: req.query.status as string | undefined,
      triageLevel: req.query.triageLevel as string | undefined,
      department: req.query.department as string | undefined,
      pipelineStatus: req.query.pipelineStatus as string | undefined,
      search: req.query.search as string | undefined,
      organizationId: req.tenantOrgId,
    }
    res.json(await caseService.listCases(filters))
  })
)

router.post(
  '/',
  validateBody(createCaseSchema),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const created = await caseService.createCase(
      { ...req.body, organizationId: req.tenantOrgId },
      actorId
    )
    res.status(201).json(created)
  })
)

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getCase(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(await caseService.updateCase(routeParam(req.params.id), req.body, actorId, req.tenantOrgId))
  })
)

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const archived = await caseService.archiveCase(routeParam(req.params.id), actorId, req.tenantOrgId)
    res.json(archived)
  })
)

router.post(
  '/:id/pipeline/trigger',
  pipelineLimiter,
  pipelineOrgLimiter,
  requireRole('doctor', 'hospital_admin'),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const result = await caseService.triggerPipeline(routeParam(req.params.id), actorId, req.tenantOrgId)
    res.status(202).json(result)
  })
)

router.get(
  '/:id/pipeline/status',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getPipelineStatus(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.get(
  '/:id/pipeline-status',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getDetailedPipelineStatus(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.get(
  '/:id/differential',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getDifferential(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.put(
  '/:id/differential/:dxId',
  requireRole('doctor', 'hospital_admin'),
  validateBody(diagnosisDecisionSchema),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const { decision, doctorNote, modifiedDiagnosis, overrideReasonCode, overrideReasonNote } = req.body
    res.json(
      await caseService.updateDiagnosisDecision(
        routeParam(req.params.id),
        routeParam(req.params.dxId),
        decision,
        actorId,
        doctorNote,
        modifiedDiagnosis,
        overrideReasonCode as OverrideReasonCode | undefined,
        overrideReasonNote,
        req.tenantOrgId
      )
    )
  })
)

router.get(
  '/:id/vitals',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getCaseVitals(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.post(
  '/:id/vitals',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.status(201).json(await caseService.addCaseVitals(routeParam(req.params.id), req.body, actorId, req.tenantOrgId))
  })
)

router.get(
  '/:id/labs',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getCaseLabs(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.post(
  '/:id/labs',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const labs = Array.isArray(req.body) ? req.body : [req.body]
    res.status(201).json(await caseService.addCaseLabs(routeParam(req.params.id), labs, actorId, req.tenantOrgId))
  })
)

router.get(
  '/:id/notes',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getCaseNotes(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.post(
  '/:id/notes',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const { content, authorName = 'Clinician' } = req.body as { content: string; authorName?: string }
    res.status(201).json(
      await caseService.addCaseNote(routeParam(req.params.id), content, authorName, actorId, req.tenantOrgId)
    )
  })
)

router.get(
  '/:id/documents',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getCaseDocuments(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.post(
  '/:id/documents',
  uploadLimiter,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' })
      return
    }
    const description = typeof req.body.description === 'string' ? req.body.description : undefined
    const doc = await caseService.addCaseDocument(
      routeParam(req.params.id),
      req.file,
      description,
      actorId,
      req.tenantOrgId
    )
    res.status(201).json(doc)
  })
)

router.get(
  '/:id/documents/:docId/file',
  asyncHandler(async (req, res) => {
    const { buffer, contentType, fileName } = await caseService.getCaseDocumentFile(
      routeParam(req.params.id),
      routeParam(req.params.docId),
      req.tenantOrgId
    )
    res.setHeader('Content-Type', contentType)
    res.setHeader('Content-Disposition', `inline; filename="${fileName.replace(/"/g, '')}"`)
    res.setHeader('Cache-Control', 'private, max-age=60')
    res.send(buffer)
  })
)

router.get(
  '/:id/alerts',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getCaseAlerts(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.get(
  '/:id/agent-outputs',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getAgentStatus(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.get(
  '/:id/agents/status',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getAgentStatus(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.get(
  '/:id/risk-scores',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getCaseRiskScores(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.get(
  '/:id/conflicts',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getCaseConflicts(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.get(
  '/:id/print',
  asyncHandler(async (req, res) => {
    res.json(await caseService.getPrintableCase(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.get(
  '/:id/fhir',
  asyncHandler(async (req, res) => {
    const bundle = await caseService.getCaseFhirBundle(routeParam(req.params.id), req.tenantOrgId)
    res.setHeader('Content-Type', 'application/fhir+json')
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="case-${routeParam(req.params.id)}-fhir.json"`
    )
    res.json(bundle)
  })
)

router.post(
  '/:id/agents/:agentId/retrigger',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    await caseService.retriggerAgent(
      routeParam(req.params.id),
      routeParam(req.params.agentId) as never,
      actorId,
      req.tenantOrgId
    )
    res.status(204).send()
  })
)

const assignDoctorSchema = z.object({
  assignedDoctorId: z.string().min(1),
})

router.post(
  '/:id/assign-doctor',
  requireRole('hospital_admin', 'front_desk'),
  validateBody(assignDoctorSchema),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const result = await caseService.assignDoctor(
      routeParam(req.params.id),
      req.body.assignedDoctorId,
      actorId,
      req.tenantOrgId
    )
    res.json(result)
  })
)

export default router
