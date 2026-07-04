import { z } from 'zod'

const envSchema = z.object({
  PORT: z.coerce.number().default(8000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  CLERK_SECRET_KEY: z.string().optional(),
  ORG_ID: z.string().default('org-default'),
})

export const env = envSchema.parse(process.env)
