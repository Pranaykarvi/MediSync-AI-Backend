import { Router } from 'express'
import { clerkMiddleware, requireAuth } from '../middleware/auth'
import { standardLimiter } from '../middleware/rateLimiter'
import { loadOrganizationMember, enforceMemberAccess } from '../middleware/orgAuth'
import { requireApiRouteAccess } from '../middleware/routeAccess'
import { attachTenantContext } from '../middleware/tenantContext'
import publicRouter from './routes/public'
import platformRouter from './routes/platform'
import orgRouter from './routes/org'
import casesRouter from './routes/cases'
import patientsRouter from './routes/patients'
import alertsRouter from './routes/alerts'
import analyticsRouter from './routes/analytics'
import prescriptionsRouter from './routes/prescriptions'
import telemedicineRouter from './routes/telemedicine'
import operationsRouter from './routes/operations'
import auditRouter from './routes/audit'
import researchRouter from './routes/research'
import communityHealthRouter from './routes/communityHealth'
import usersRouter from './routes/users'
import voiceRouter from './routes/voice'
import receptionRouter from './routes/reception'
import { ultravoxWebhookHandler } from './routes/voicePublic'

export const apiRouter = Router()

apiRouter.use(clerkMiddleware)

// Public routes — no auth
apiRouter.use('/public', publicRouter)

// Ultravox call-lifecycle webhook (spec path) — signed by Ultravox, no Clerk auth
apiRouter.post('/voice/webhook/ultravox', ultravoxWebhookHandler)

// Platform admin routes — separate Clerk auth gate inside router
apiRouter.use('/platform', platformRouter)

apiRouter.use(standardLimiter)
apiRouter.use(requireAuth)
apiRouter.use(loadOrganizationMember)

// Org admin routes — before global member enforcement (hospital_admin inviting members)
apiRouter.use('/org', orgRouter)

apiRouter.use(enforceMemberAccess)
apiRouter.use(attachTenantContext)
apiRouter.use(requireApiRouteAccess())

apiRouter.use('/cases', casesRouter)
apiRouter.use('/patients', patientsRouter)
apiRouter.use('/alerts', alertsRouter)
apiRouter.use('/analytics', analyticsRouter)
apiRouter.use('/prescriptions', prescriptionsRouter)
apiRouter.use('/telemedicine', telemedicineRouter)
apiRouter.use('/operations', operationsRouter)
apiRouter.use('/audit', auditRouter)
apiRouter.use('/research', researchRouter)
apiRouter.use('/community-health', communityHealthRouter)
apiRouter.use('/reception', receptionRouter)
apiRouter.use('/users', usersRouter)
apiRouter.use('/voice', voiceRouter)
