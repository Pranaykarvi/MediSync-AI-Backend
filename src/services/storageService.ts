import { getSupabase } from '../config/supabase'
import { env } from '../config/env'
import { logger } from '../lib/logger'
import type { SupabaseClient } from '@supabase/supabase-js'

let bucketReady: Promise<boolean> | null = null

/**
 * Ensure the configured private storage bucket exists.
 * Safe to call repeatedly — caches the first successful check.
 */
export async function ensureStorageBucket(): Promise<boolean> {
  if (!bucketReady) {
    bucketReady = (async () => {
      const supabase = getSupabase()
      if (!supabase) {
        logger.warn('Supabase not configured — document files stay local only')
        return false
      }

      const bucket = env.SUPABASE_STORAGE_BUCKET
      try {
        const { data: buckets, error: listError } = await supabase.storage.listBuckets()
        if (listError) {
          logger.warn('Could not list storage buckets', { error: listError.message })
        }

        const exists = (buckets ?? []).some((b: { name: string }) => b.name === bucket)
        if (!exists) {
          const { error: createError } = await supabase.storage.createBucket(bucket, {
            public: false,
            fileSizeLimit: 52_428_800,
          })
          if (createError && !/already exists|duplicate/i.test(createError.message)) {
            logger.error('Failed to create storage bucket', {
              bucket,
              error: createError.message,
            })
            bucketReady = null
            return false
          }
          logger.info('Created Supabase storage bucket', { bucket })
        }
        return true
      } catch (err) {
        logger.error('Storage bucket ensure failed', {
          bucket,
          error: err instanceof Error ? err.message : String(err),
        })
        bucketReady = null
        return false
      }
    })()
  }
  return bucketReady
}

export async function uploadToStorage(
  storagePath: string,
  buffer: Buffer,
  contentType: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabase()
  if (!supabase) {
    return { ok: false, error: 'Supabase not configured' }
  }

  const ready = await ensureStorageBucket()
  if (!ready) {
    return { ok: false, error: 'Storage bucket unavailable' }
  }

  const bucket = env.SUPABASE_STORAGE_BUCKET
  const { error } = await supabase.storage.from(bucket).upload(storagePath, buffer, {
    contentType,
    upsert: true,
  })

  if (error) {
    return { ok: false, error: error.message }
  }
  return { ok: true }
}

export async function downloadFromStorage(
  storagePath: string
): Promise<{ buffer: Buffer } | { error: string }> {
  const supabase = getSupabase()
  if (!supabase) {
    return { error: 'Supabase not configured' }
  }

  const ready = await ensureStorageBucket()
  if (!ready) {
    return { error: 'Storage bucket unavailable' }
  }

  const relative = storagePath.replace(/^local:\/\//, '')
  const bucket = env.SUPABASE_STORAGE_BUCKET
  const { data, error } = await supabase.storage.from(bucket).download(relative)
  if (error || !data) {
    return { error: error?.message ?? 'Download failed' }
  }
  return { buffer: Buffer.from(await data.arrayBuffer()) }
}

export function getStorageClient(): SupabaseClient | null {
  return getSupabase()
}
