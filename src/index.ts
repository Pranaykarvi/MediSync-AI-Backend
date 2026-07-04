import 'dotenv/config'
import { createApp } from './app'
import { env } from './config/env'

const app = createApp()

app.listen(env.PORT, () => {
  console.log(`MediSync AI API running on http://localhost:${env.PORT}`)
  console.log(`Health check: http://localhost:${env.PORT}/health`)
  console.log(`API base: http://localhost:${env.PORT}/api/v1`)
})
