import rateLimit from 'express-rate-limit'
import { env } from '../config/env'

export const standardLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX_REQUESTS,
  message: { error: 'Too many requests, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
})

export const pipelineLimiter = rateLimit({
  windowMs: 60_000,
  max: 10,
  message: { error: 'Pipeline rate limit exceeded' },
  standardHeaders: true,
  legacyHeaders: false,
})

/**
 * Per-organization pipeline limiter (Task D.3): max 10 analyses per minute per
 * org, keyed by tenant org id (falls back to client IP if org is unresolved).
 * Must run after attachTenantContext so req.tenantOrgId is populated.
 */
export const pipelineOrgLimiter = rateLimit({
  windowMs: 60_000,
  max: 10,
  // This limiter runs after auth + attachTenantContext, so an org id is always
  // present here; the 'no-org' bucket is an unreachable safety fallback.
  keyGenerator: (req) =>
    `org:${req.tenantOrgId || req.auth?.orgId || req.member?.organizationId || 'no-org'}`,
  message: {
    error: 'Pipeline rate limit exceeded',
    message: 'Maximum 10 analyses per minute per organization.',
    code: 'PIPELINE_RATE_LIMIT',
  },
  standardHeaders: true,
  legacyHeaders: false,
})

export const authLimiter = rateLimit({
  windowMs: 900_000,
  max: 20,
  message: { error: 'Too many auth attempts' },
  standardHeaders: true,
  legacyHeaders: false,
})

export const uploadLimiter = rateLimit({
  windowMs: 60_000,
  max: 20,
  message: { error: 'Upload rate limit exceeded' },
  standardHeaders: true,
  legacyHeaders: false,
})

export const publicDemoLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: { error: 'Too many demo requests from this IP. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
})
