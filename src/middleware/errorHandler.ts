import type { NextFunction, Request, Response } from 'express'
import { ZodError } from 'zod'
import { logger } from '../lib/logger'
import { env } from '../config/env'

export class AppError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code?: string
  ) {
    super(message)
    this.name = 'AppError'
  }
}

/** @deprecated Use AppError — kept for existing route compatibility */
export const ApiError = AppError

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Validation Error',
      issues: err.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    })
    return
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
    })
    return
  }

  // Map raw Postgres/Supabase constraint violations to sensible HTTP codes,
  // without leaking the underlying SQL detail to the client.
  const pgCode = getPostgresErrorCode(err)
  if (pgCode === '23505') {
    logger.warn('Unique constraint violation', { code: pgCode })
    res.status(409).json({ error: 'Resource already exists', code: 'CONFLICT' })
    return
  }
  if (pgCode === '23503') {
    logger.warn('Foreign key violation', { code: pgCode })
    res.status(400).json({ error: 'Invalid reference', code: 'BAD_REFERENCE' })
    return
  }

  logger.error('Unhandled error', {
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
    clerk: getClerkErrorDetailsSafe(err),
  })

  res.status(500).json({
    error: 'Internal server error',
    message:
      env.NODE_ENV === 'development'
        ? err instanceof Error
          ? err.message
          : String(err)
        : 'Something went wrong',
  })
}

function getPostgresErrorCode(err: unknown): string | undefined {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return undefined
}

function getClerkErrorDetailsSafe(err: unknown): unknown {
  if (!err || typeof err !== 'object') return undefined
  const e = err as { status?: number; errors?: unknown }
  if (e.errors || e.status === 422) {
    return { status: e.status, errors: e.errors }
  }
  return undefined
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next)
  }
}
