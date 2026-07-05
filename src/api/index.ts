import { Router } from 'express'
import { clerkMiddleware, requireAuth } from '../middleware/auth'
import { standardLimiter } from '../middleware/rateLimiter'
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

export const apiRouter = Router()

apiRouter.use(clerkMiddleware)
apiRouter.use(standardLimiter)
apiRouter.use(requireAuth)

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
apiRouter.use('/users', usersRouter)
