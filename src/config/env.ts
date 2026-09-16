import { z } from 'zod'

const envSchema = z.object({
  PORT: z.coerce.number().default(8000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGIN: z.string().default('http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003'),
  ORG_ID: z.string().default('org-default'),

  SUPABASE_URL: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_STORAGE_BUCKET: z.string().default('medisync-documents'),

  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  OPENAI_EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),

  PINECONE_API_KEY: z.string().optional(),
  PINECONE_INDEX_NAME: z.string().default('medisync-clinical'),
  PINECONE_ENVIRONMENT: z.string().default('us-east-1'),

  CLERK_SECRET_KEY: z.string().optional(),
  CLERK_PUBLISHABLE_KEY: z.string().optional(),

  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM_EMAIL: z.string().default('alerts@medisync.space'),

  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM_NUMBER: z.string().optional(),
  TWILIO_VOICE_NUMBER: z.string().optional(),
  TWILIO_WHATSAPP_FROM: z.string().optional(),

  IDSP_API_URL: z.string().default('https://idsp.nic.in/api'),
  IDSP_API_KEY: z.string().optional(),

  PUBMED_API_KEY: z.string().optional(),
  PUBMED_BASE_URL: z
    .string()
    .default('https://eutils.ncbi.nlm.nih.gov/entrez/eutils'),

  ABDM_CLIENT_ID: z.string().optional(),
  ABDM_CLIENT_SECRET: z.string().optional(),
  ABDM_BASE_URL: z.string().default('https://dev.abdm.gov.in/gateway'),

  PIPELINE_TIMEOUT_MS: z.coerce.number().default(60000),
  PIPELINE_MAX_RETRIES: z.coerce.number().default(2),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(900000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().default(100),

  APP_LOGIN_URL: z.string().default('http://localhost:3000/sign-in'),
  TEMP_PASSWORD_EXPIRY_DAYS: z.coerce.number().default(7),

  ULTRAVOX_API_KEY: z.string().optional(),
  ULTRAVOX_VOICE_PATIENT_INTAKE: z.string().optional(),
  ULTRAVOX_VOICE_DOCTOR_DICTATION: z.string().optional(),
  ULTRAVOX_VOICE_APPOINTMENT_TAKER: z.string().optional(),
  ULTRAVOX_VOICE_DOCTOR_LINE: z.string().optional(),

  DEIDENTIFY_SALT: z.string().default('medisync-dev-salt'),
})

export const env = envSchema.parse(process.env)

const PRODUCTION_REQUIRED_VARS = [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'OPENAI_API_KEY',
] as const

/**
 * Optional integrations that degrade gracefully when unconfigured. We warn at
 * startup (rather than failing) so operators can see exactly which features are
 * running in fallback mode instead of debugging a silent no-op later. A value
 * counts as "unconfigured" when it is empty or an obvious placeholder.
 */
const OPTIONAL_SERVICE_VARS: Array<{ key: string; feature: string }> = [
  { key: 'ULTRAVOX_API_KEY', feature: 'voice agents (Aarogya intake, Doctor Line)' },
  { key: 'PINECONE_API_KEY', feature: 'clinical knowledge retrieval / patient vault search' },
  { key: 'CLERK_SECRET_KEY', feature: 'authentication' },
  { key: 'RESEND_API_KEY', feature: 'email notifications' },
  { key: 'TWILIO_ACCOUNT_SID', feature: 'SMS / WhatsApp notifications' },
  { key: 'IDSP_API_KEY', feature: 'live outbreak surveillance (falls back to static priors)' },
  { key: 'ABDM_CLIENT_ID', feature: 'ABHA / ABDM health-record linkage' },
]

function isUnconfigured(value: string | undefined): boolean {
  if (!value || value.trim() === '') return true
  return /^(your[-_]|changeme|change-me|placeholder|xxx|\.\.\.|AC\.\.\.)/i.test(value.trim())
}

export function validateEnv(): void {
  const nodeEnv = env.NODE_ENV
  const missing = PRODUCTION_REQUIRED_VARS.filter((key) => !process.env[key])

  if (missing.length > 0) {
    if (nodeEnv === 'production') {
      console.error(
        `Missing required environment variables for production: ${missing.join(', ')}`
      )
      process.exit(1)
    }
    console.warn(
      `[dev] Optional services not configured (${missing.join(', ')}). Using in-memory fallbacks where available.`
    )
  }

  const degraded = OPTIONAL_SERVICE_VARS.filter(({ key }) => isUnconfigured(process.env[key]))
  if (degraded.length > 0) {
    console.warn('⚠️  Some integrations are unconfigured — the following features run in fallback/degraded mode:')
    for (const { key, feature } of degraded) {
      console.warn(`   • ${key} missing → ${feature}`)
    }
  }
}

export function isProduction(): boolean {
  return env.NODE_ENV === 'production'
}
