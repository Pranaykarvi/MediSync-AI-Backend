/**
 * crdlThresholdService unit tests.
 * Supabase (config/supabase) and the winston logger are mocked — no real DB calls.
 *
 * NOTE: located in src/tests/ (not src/services/__tests__/) because vitest.config
 * only discovers test files under the src/tests directory.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// Hoisted mock plumbing: a chainable Supabase query-builder stub whose terminal
// (single/limit) resolves to a configured result, and which is itself awaitable
// (thenable) for count/update chains. updateSpy captures update() payloads.
const h = vi.hoisted(() => {
  const updateSpy = vi.fn()
  const mockFrom = vi.fn()
  const qb = (result: unknown) => {
    const b: Record<string, unknown> = {
      select: vi.fn(() => b),
      eq: vi.fn(() => b),
      not: vi.fn(() => b),
      order: vi.fn(() => b),
      limit: vi.fn(() => Promise.resolve(result)),
      single: vi.fn(() => Promise.resolve(result)),
      update: vi.fn((payload: unknown) => {
        updateSpy(payload)
        return b
      }),
      then: (resolve: (v: unknown) => void) => resolve(result),
    }
    return b
  }
  return {
    updateSpy,
    mockFrom,
    qb,
    getSupabase: vi.fn(() => ({ from: mockFrom })),
  }
})

vi.mock('../config/supabase', () => ({
  getSupabase: h.getSupabase,
  isSupabaseConfigured: true,
}))

vi.mock('../lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

import {
  getDebateThreshold,
  shouldTriggerDebate,
  recalibrateIfNeeded,
  setTargetFlagRate,
  saveRDSAndRecalibrate,
} from '../services/crdlThresholdService'

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

beforeEach(() => {
  h.mockFrom.mockReset()
  h.updateSpy.mockReset()
})

describe('getDebateThreshold', () => {
  it('1. returns 0.35 when nCases < 50', async () => {
    h.mockFrom.mockReturnValueOnce(
      h.qb({ data: { rds_threshold: 0.7, rds_threshold_n_cases: 10 }, error: null })
    )
    await expect(getDebateThreshold(ORG)).resolves.toBe(0.35)
  })

  it('2. returns the calibrated value when nCases >= 50', async () => {
    h.mockFrom.mockReturnValueOnce(
      h.qb({ data: { rds_threshold: 0.62, rds_threshold_n_cases: 200 }, error: null })
    )
    await expect(getDebateThreshold(ORG)).resolves.toBe(0.62)
  })
})

describe('shouldTriggerDebate', () => {
  it('3. shouldDebate=false when rdsScore < threshold', async () => {
    h.mockFrom.mockReturnValueOnce(
      h.qb({ data: { rds_threshold: 0.5, rds_threshold_n_cases: 200 }, error: null })
    )
    const res = await shouldTriggerDebate(0.3, ORG)
    expect(res.shouldDebate).toBe(false)
    expect(res.thresholdUsed).toBe(0.5)
    expect(res.isCalibrated).toBe(true)
  })

  it('4. shouldDebate=true when rdsScore > threshold', async () => {
    h.mockFrom.mockReturnValueOnce(
      h.qb({ data: { rds_threshold: 0.5, rds_threshold_n_cases: 200 }, error: null })
    )
    const res = await shouldTriggerDebate(0.7, ORG)
    expect(res.shouldDebate).toBe(true)
    expect(res.thresholdUsed).toBe(0.5)
  })
})

describe('recalibrateIfNeeded', () => {
  it('5. does nothing when nCases < 50', async () => {
    h.mockFrom.mockReturnValueOnce(h.qb({ count: 30 })) // count query only
    await recalibrateIfNeeded(ORG)
    expect(h.mockFrom).toHaveBeenCalledTimes(1) // returned before org/scores/persist
    expect(h.updateSpy).not.toHaveBeenCalled()
  })

  it('6. computes the (1 - targetFlagRate) percentile and clamps to [0.20, 0.95]', async () => {
    // 50-case window; the 90th-percentile pick lands on 1.0 -> clamped to 0.95.
    // (Illustrative small case [0.1..1.0]: idx = floor(10*0.9)=9 -> 1.0 -> 0.95.)
    const scores = [...Array(45).fill(0.5), ...Array(5).fill(1.0)]
    h.mockFrom
      .mockReturnValueOnce(h.qb({ count: 50 })) // count = 50 (>=50 and 50 % 50 === 0)
      .mockReturnValueOnce(
        h.qb({ data: { rds_threshold_target_flag_rate: 0.1 }, error: null })
      ) // org target flag rate
      .mockReturnValueOnce(
        h.qb({ data: scores.map((s) => ({ rds_score: s })), error: null })
      ) // recent RDS window
      .mockReturnValueOnce(h.qb({ error: null })) // persist

    await recalibrateIfNeeded(ORG)

    expect(h.updateSpy).toHaveBeenCalledTimes(1)
    expect(h.updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ rds_threshold: 0.95, rds_threshold_n_cases: 50 })
    )
  })
})

describe('setTargetFlagRate', () => {
  it('7. throws when value < 0.01', async () => {
    await expect(setTargetFlagRate(ORG, 0.005)).rejects.toThrow(/between 0\.01 and 0\.5/)
    expect(h.updateSpy).not.toHaveBeenCalled()
  })

  it('8. throws when value > 0.50', async () => {
    await expect(setTargetFlagRate(ORG, 0.6)).rejects.toThrow(/between 0\.01 and 0\.5/)
    expect(h.updateSpy).not.toHaveBeenCalled()
  })
})

describe('saveRDSAndRecalibrate', () => {
  it('9. updates the case with the correct rds_score and debate_triggered', async () => {
    // Default builder resolves the case UPDATE and the fire-and-forget recalibrate
    // count query (count=1 -> recalibrate returns early).
    h.mockFrom.mockReturnValue(h.qb({ count: 1, error: null }))

    await saveRDSAndRecalibrate('CASE-1', ORG, 0.42, true, 0.35, 4)
    await Promise.resolve() // let the fire-and-forget recalibrate settle

    expect(h.updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        rds_score: 0.42,
        debate_triggered: true,
        threshold_used: 0.35,
        agents_completed: 4,
      })
    )
  })
})
