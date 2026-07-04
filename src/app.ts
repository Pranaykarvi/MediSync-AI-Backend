import express from 'express'
import cors from 'cors'
import { env } from './config/env'
import { errorHandler } from './middleware/errorHandler'
import casesRoutes from './routes/cases.routes'
import patientsRoutes from './routes/patients.routes'
import alertsRoutes from './routes/alerts.routes'
import analyticsRoutes from './routes/analytics.routes'
import prescriptionsRoutes from './routes/prescriptions.routes'
import telemedicineRoutes from './routes/telemedicine.routes'
import operationsRoutes from './routes/operations.routes'
import auditRoutes from './routes/audit.routes'
import usersRoutes from './routes/users.routes'
import researchRoutes from './routes/research.routes'
import communityHealthRoutes from './routes/communityHealth.routes'

export function createApp() {
  const app = express()

  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
      credentials: true,
    })
  )
  app.use(express.json({ limit: '10mb' }))

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'medisync-ai-backend', version: '0.1.0' })
  })

  const api = express.Router()
  api.use('/cases', casesRoutes)
  api.use('/patients', patientsRoutes)
  api.use('/alerts', alertsRoutes)
  api.use('/analytics', analyticsRoutes)
  api.use('/prescriptions', prescriptionsRoutes)
  api.use('/telemedicine', telemedicineRoutes)
  api.use('/operations', operationsRoutes)
  api.use('/audit', auditRoutes)
  api.use('/users', usersRoutes)
  api.use('/research', researchRoutes)
  api.use('/community-health', communityHealthRoutes)

  app.use('/api/v1', api)
  app.use(errorHandler)

  return app
}
