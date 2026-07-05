import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { env } from './env'

export const isSupabaseConfigured = Boolean(
  env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
)

let client: SupabaseClient | null = null

if (isSupabaseConfigured) {
  client = createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
    db: { schema: 'public' },
  })
}

export function getSupabase(): SupabaseClient | null {
  return client
}
