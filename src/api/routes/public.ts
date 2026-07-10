import { Router } from 'express'
import { z } from 'zod'
import { asyncHandler } from '../../middleware/errorHandler'
import { publicDemoLimiter } from '../../middleware/rateLimiter'
import * as demoRequestService from '../../services/demoRequestService'
import voicePublicRouter from './voicePublic'

const router = Router()

const demoRequestSchema = z.object({
  hospitalName: z.string().min(2).max(200),
  contactName: z.string().min(2).max(120),
  contactEmail: z.string().email(),
  contactPhone: z.string().max(30).optional(),
  tierInterest: z.enum(['rural', 'semi-urban', 'urban']).optional(),
  message: z.string().max(2000).optional(),
  website: z.string().max(0).optional(), // honeypot — must be empty
})

router.post(
  '/demo-requests',
  publicDemoLimiter,
  asyncHandler(async (req, res) => {
    const parsed = demoRequestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() })
      return
    }

    if (parsed.data.website) {
      res.status(201).json({ message: 'Request received', id: 'ok' })
      return
    }

    const created = await demoRequestService.createDemoRequest(parsed.data)
    res.status(201).json(created)
  })
)

router.use('/voice', voicePublicRouter)

export default router
