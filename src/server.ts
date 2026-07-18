import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import { apiRouter } from './api/index'
import { errorHandler } from './middleware/errorHandler'
import { requestLogger } from './middleware/requestLogger'
import { logger } from './lib/logger'
import { env, validateEnv } from './config/env'
import { startScheduler } from './jobs/scheduler'

validateEnv()

const app = express()

app.use(helmet())

const corsOrigins = env.CORS_ORIGIN.split(',').map((origin) => origin.trim())
app.use(
  cors({
    origin: corsOrigins.length === 1 ? corsOrigins[0] : corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'x-dev-user-id',
      'x-dev-role',
      'x-dev-org-id',
      'x-dev-platform-admin',
    ],
  })
)

app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true, limit: '10mb' }))
app.use(morgan('combined'))
app.use(requestLogger)

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'MediSync AI Backend',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV,
  })
})

app.use('/api/v1', apiRouter)

app.use((_req, res) => {
  res.status(404).json({ error: 'Route not found' })
})

app.use(errorHandler)

if (require.main === module) {
  startScheduler()
  void import('./config/ultravox')
    .then(({ initUltravoxVoices }) => initUltravoxVoices())
    .catch(() => undefined)
  void import('./services/storageService')
    .then(({ ensureStorageBucket }) => ensureStorageBucket())
    .catch(() => undefined)
  app.listen(env.PORT, () => {
    logger.info(`MediSync AI Backend running on port ${env.PORT}`)
    logger.info(`Environment: ${env.NODE_ENV}`)
    logger.info(`CORS origins: ${corsOrigins.join(', ')}`)
  })
}

export default app
