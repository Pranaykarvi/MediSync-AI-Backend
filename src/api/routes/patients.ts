import { Router } from 'express'
import { z } from 'zod'
import { asyncHandler } from '../../middleware/errorHandler'
import { requireRole } from '../../middleware/orgAuth'
import { validateBody } from '../../middleware/validate'
import * as patientService from '../../services/patientService'
import * as healthRecordService from '../../services/healthRecordService'
import { routeParam } from '../../lib/routeParams'

const router = Router()

const createPatientSchema = z.object({
  name: z.string().min(2),
  dateOfBirth: z.string().optional(),
  age: z.number().optional(),
  gender: z.enum(['male', 'female', 'other']),
  abhaId: z.string().optional(),
  contact: z.string().optional(),
  email: z.string().email().optional(),
  language: z.string().default('en-IN'),
  bloodGroup: z.string().optional(),
  district: z.string().optional(),
  state: z.string().optional(),
  tier: z.enum(['rural', 'semi-urban', 'urban']).optional(),
  chronicConditions: z.array(z.string()).optional(),
  allergies: z.array(z.string()).optional(),
})

const abhaLookupSchema = z.object({
  abhaId: z.string().min(10),
})

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const search = req.query.search as string | undefined
    const patients = await patientService.listPatients({
      ...(search ? { search } : {}),
      organizationId: req.tenantOrgId,
    })
    res.json(patients)
  })
)

router.post(
  '/',
  validateBody(createPatientSchema),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const { district, state, tier, ...rest } = req.body
    const payload = {
      ...rest,
      location: { district, state, tier: tier ?? 'urban' },
      organizationId: req.tenantOrgId,
    }
    res.status(201).json(await patientService.createPatient(payload, actorId))
  })
)

router.post(
  '/abha-lookup',
  validateBody(abhaLookupSchema),
  asyncHandler(async (req, res) => {
    const found = await patientService.lookupByAbha(req.body.abhaId, req.tenantOrgId)
    if (!found) {
      res.status(404).json({ error: 'Patient not found' })
      return
    }
    res.json(found)
  })
)

router.get(
  '/abha/:abhaId',
  asyncHandler(async (req, res) => {
    const found = await patientService.lookupByAbha(routeParam(req.params.abhaId), req.tenantOrgId)
    if (!found) {
      res.status(404).json({ error: 'Patient not found' })
      return
    }
    res.json(found)
  })
)

router.get(
  '/:id/cases',
  asyncHandler(async (req, res) => {
    res.json(await patientService.getPatientCases(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.get(
  '/:id/vitals',
  asyncHandler(async (req, res) => {
    res.json(await patientService.getPatientVitals(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.get(
  '/:id/prescriptions',
  asyncHandler(async (req, res) => {
    res.json(await patientService.getPatientPrescriptions(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.get(
  '/:id/vault',
  asyncHandler(async (req, res) => {
    const orgId = req.tenantOrgId!
    const { getPatientVaultOverview } = await import('../../services/vaultService')
    res.json(await getPatientVaultOverview(routeParam(req.params.id), orgId, orgId))
  })
)

router.post(
  '/:id/vault/index',
  asyncHandler(async (req, res) => {
    const orgId = req.tenantOrgId!
    const patientId = routeParam(req.params.id)
    const { indexPatientDocumentsFromCases } = await import('../../services/vaultService')
    const indexed = await indexPatientDocumentsFromCases(patientId, orgId)
    res.json({ indexed })
  })
)

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await patientService.getPatient(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(
      await patientService.updatePatient(routeParam(req.params.id), req.body, actorId, req.tenantOrgId)
    )
  })
)

router.get(
  '/:id/health-timeline',
  requireRole('doctor', 'nurse', 'hospital_admin'),
  asyncHandler(async (req, res) => {
    const eventTypes =
      typeof req.query.eventTypes === 'string' && req.query.eventTypes.length > 0
        ? (req.query.eventTypes.split(',') as healthRecordService.HealthRecordEventType[])
        : undefined
    res.json(
      await healthRecordService.getPatientTimeline(routeParam(req.params.id), req.tenantOrgId!, {
        limit: req.query.limit ? Number(req.query.limit) : 50,
        offset: req.query.offset ? Number(req.query.offset) : 0,
        eventTypes,
      })
    )
  })
)

router.get(
  '/:id/health-summary',
  requireRole('doctor', 'nurse', 'hospital_admin'),
  asyncHandler(async (req, res) => {
    res.json(
      await healthRecordService.getPatientHealthSummary(routeParam(req.params.id), req.tenantOrgId!)
    )
  })
)

export default router
