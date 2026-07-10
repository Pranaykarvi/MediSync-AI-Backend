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
