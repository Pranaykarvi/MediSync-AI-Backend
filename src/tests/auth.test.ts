/**
 * requireAuth edge cases (Task H.3): expired/malformed/missing tokens must
 * produce 401 responses, never 500.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Request, Response } from 'express'

vi.mock('../config/env', () => ({
  env: { NODE_ENV: 'test', ORG_ID: 'org-default' },
}))

const getAuthMock = vi.fn()
vi.mock('@clerk/express', () => ({
  getAuth: (...args: unknown[]) => getAuthMock(...args),
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}))

import { requireAuth } from '../middleware/auth'

function mockRes() {
  const res: Partial<Response> & { statusCode?: number; body?: unknown } = {}
  res.status = vi.fn((code: number) => {
    res.statusCode = code
    return res as Response
  }) as unknown as Response['status']
  res.json = vi.fn((payload: unknown) => {
    res.body = payload
    return res as Response
  }) as unknown as Response['json']
  return res as Response & { statusCode?: number; body?: { code?: string } }
}

const baseReq = () => ({ headers: {} }) as unknown as Request

describe('requireAuth (Task H.3)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns 401 (not 500) when the token is malformed/getAuth throws', () => {
    getAuthMock.mockImplementation(() => {
      throw new Error('jwt malformed')
    })
    const res = mockRes()
    const next = vi.fn()
    requireAuth(baseReq(), res, next)
    expect(res.statusCode).toBe(401)
    expect(res.body?.code).toBe('INVALID_SESSION')
    expect(next).not.toHaveBeenCalled()
  })

  it('returns 401 when there is no authenticated user', () => {
    getAuthMock.mockReturnValue({ userId: null })
    const res = mockRes()
    const next = vi.fn()
    requireAuth(baseReq(), res, next)
    expect(res.statusCode).toBe(401)
    expect(res.body?.code).toBe('AUTH_REQUIRED')
    expect(next).not.toHaveBeenCalled()
  })

  it('calls next() and sets req.auth for a valid session', () => {
    getAuthMock.mockReturnValue({ userId: 'user_1', orgId: 'org_1' })
    const req = baseReq()
    const res = mockRes()
    const next = vi.fn()
    requireAuth(req, res, next)
    expect(next).toHaveBeenCalledOnce()
    expect(req.auth).toEqual({ userId: 'user_1', orgId: 'org_1' })
  })
})
