import { Router } from 'express'
import { z } from 'zod'
import { asyncHandler } from '../../middleware/errorHandler'
import { validateBody } from '../../middleware/validate'
import * as patientService from '../../services/patientService'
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
    const orgId = req.auth?.orgId
    const patients = await patientService.listPatients({
      ...(search ? { search } : {}),
      ...(orgId ? { organizationId: orgId } : {}),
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
    }
    res.status(201).json(await patientService.createPatient(payload, actorId))
  })
)

router.post(
  '/abha-lookup',
  validateBody(abhaLookupSchema),
  asyncHandler(async (req, res) => {
    const found = await patientService.lookupByAbha(req.body.abhaId)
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
    const found = await patientService.lookupByAbha(routeParam(req.params.abhaId))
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
    res.json(await patientService.getPatientCases(routeParam(req.params.id)))
  })
)

router.get(
  '/:id/vitals',
  asyncHandler(async (req, res) => {
    res.json(await patientService.getPatientVitals(routeParam(req.params.id)))
  })
)

router.get(
  '/:id/prescriptions',
  asyncHandler(async (req, res) => {
    res.json(await patientService.getPatientPrescriptions(routeParam(req.params.id)))
  })
)

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await patientService.getPatient(routeParam(req.params.id)))
  })
)

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    res.json(await patientService.updatePatient(routeParam(req.params.id), req.body, actorId))
  })
)

export default router
