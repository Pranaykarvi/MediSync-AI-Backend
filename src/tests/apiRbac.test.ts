import { describe, it, expect } from 'vitest'
import { canAccessRoute } from '../lib/permissions'

describe('API RBAC permission matrix', () => {
  it('denies front_desk access to analytics', () => {
    expect(canAccessRoute('front_desk', '/app/analytics')).toBe(false)
  })

  it('denies front_desk access to cases', () => {
    expect(canAccessRoute('front_desk', '/app/cases')).toBe(false)
    expect(canAccessRoute('front_desk', '/app/cases/CASE-001')).toBe(false)
  })

  it('allows doctor access to analytics (limited in UI)', () => {
    expect(canAccessRoute('doctor', '/app/analytics')).toBe(true)
  })

  it('allows hospital_admin access to analytics', () => {
    expect(canAccessRoute('hospital_admin', '/app/analytics')).toBe(true)
  })

  it('denies community_health_worker from cases', () => {
    expect(canAccessRoute('community_health_worker', '/app/cases')).toBe(false)
  })
})
