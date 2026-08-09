import { Router } from 'express'
import { z } from 'zod'
import { asyncHandler, AppError } from '../../middleware/errorHandler'
import { validateBody } from '../../middleware/validate'
import { requireRole } from '../../middleware/orgAuth'
import { routeParam } from '../../lib/routeParams'
import * as voiceService from '../../services/voiceService'

const router = Router()

// Roles permitted to open a clinician-facing Doctor Line session. Nurses and
// hospital admins brief on patients too — not only doctors.
const DOCTOR_LINE_ROLES = ['doctor', 'nurse', 'hospital_admin'] as const

const startSessionSchema = z.object({
  persona: z.enum(['patient_intake', 'doctor_dictation', 'appointment_taker', 'doctor_line']),
  patientId: z.string().optional(),
  caseId: z.string().optional(),
  language: z.string().optional(),
})

const turnSchema = z.object({
  text: z.string().min(1).max(4000),
  speaker: z.enum(['user', 'assistant']).default('user'),
  language: z.string().optional(),
})

const intakeLinkSchema = z.object({
  patientId: z.string().min(1),
  phone: z.string().optional(),
  language: z.string().optional(),
})

router.get(
  '/sessions',
  asyncHandler(async (req, res) => {
    const persona = req.query.persona as string | undefined
    const status = req.query.status as string | undefined
    res.json(
      await voiceService.listVoiceSessions({
        organizationId: req.tenantOrgId,
        persona: persona as 'appointment_taker' | undefined,
        status,
      })
    )
  })
)

router.post(
  '/sessions',
  validateBody(startSessionSchema),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    if (
      req.body.persona === 'doctor_line' &&
      !DOCTOR_LINE_ROLES.includes(req.member?.role as (typeof DOCTOR_LINE_ROLES)[number])
    ) {
      throw new AppError(
        403,
        'The doctor_line persona is only available to doctors, nurses, and hospital admins'
      )
    }
    const session = await voiceService.createVoiceSession({
      persona: req.body.persona,
      patientId: req.body.patientId,
      caseId: req.body.caseId,
      organizationId: req.tenantOrgId,
      actorId,
      language: req.body.language,
    })
    res.status(201).json(session)
  })
)

router.get(
  '/sessions/:id',
  asyncHandler(async (req, res) => {
    res.json(await voiceService.getVoiceSession(routeParam(req.params.id), req.tenantOrgId))
  })
)

router.post(
  '/sessions/:id/turn',
  validateBody(turnSchema),
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const result = await voiceService.processVoiceTurn(
      routeParam(req.params.id),
      {
        text: req.body.text,
        speaker: req.body.speaker,
        language: req.body.language,
      },
      { actorId, organizationId: req.tenantOrgId }
    )
    res.json(result)
  })
)

router.post(
  '/sessions/:id/confirm-draft',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const authorName = typeof req.body?.authorName === 'string' ? req.body.authorName : 'Clinician'
    res.json(
      await voiceService.confirmDictationDraft(
        routeParam(req.params.id),
        actorId,
        authorName,
        req.tenantOrgId
      )
    )
  })
)

router.get(
  '/preflight/:caseId',
  requireRole('doctor', 'nurse', 'hospital_admin'),
  asyncHandler(async (req, res) => {
    res.json(await voiceService.getCasePreflight(routeParam(req.params.caseId), req.tenantOrgId))
  })
)

router.post(
  '/intake-links',
  validateBody(intakeLinkSchema),
  asyncHandler(async (req, res) => {
    res.status(201).json(
      await voiceService.createPatientIntakeLink({
        patientId: req.body.patientId,
        phone: req.body.phone,
        language: req.body.language,
        organizationId: req.tenantOrgId,
      })
    )
  })
)

export default router
