import { describe, it, expect, vi } from 'vitest'

vi.mock('../config/env', () => ({
  env: { OPENAI_MODEL: 'gpt-4o-mini-test', NODE_ENV: 'test', PIPELINE_TIMEOUT_MS: 45_000 },
}))
vi.mock('../db/repository', () => ({ repository: {} }))
vi.mock('../services/auditService', () => ({ log: vi.fn() }))

import { buildConsensusDifferential } from '../agents/orchestrator'
import { agentRegistry } from '../agents/registry'
import type { AgentId } from '../types/agent'
import type { AgentResult } from '../agents/types'

const result = (agentId: string, confidence: number, status: 'complete' | 'error' = 'complete'): AgentResult =>
  ({
    agentId: agentId as AgentId,
    status,
    confidence,
    summary: `${agentId}`,
    rawOutput:
      agentId === 'hypothesis'
        ? { hypotheses: [{ rank: 1, diagnosisName: 'Dengue fever', icdCode: '1D20', confidence }] }
        : {},
    sourcesUsed: [],
    durationMs: 5,
  }) as AgentResult

describe('registry-driven consensus (no hardcoded agent list)', () => {
  it('every registered agent declares a consensusWeight and they sum to 1.0', () => {
    const weights = Object.values(agentRegistry).map((d) => d.consensusWeight)
    expect(weights.every((w) => w >= 0 && w <= 1)).toBe(true)
    expect(weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1.0, 5)
  })

  it('a newly registered agent is included in consensus scoring automatically', () => {
    const extendedRegistry = {
      ...agentRegistry,
      genomics: {
        id: 'genomics' as AgentId,
        dependsOn: ['hypothesis'] as AgentId[],
        timeoutMs: 1000,
        consensusWeight: 0.2,
        run: async () => result('genomics', 90),
        fallback: () => result('genomics', 0, 'error'),
      },
    } as unknown as typeof agentRegistry

    const results = new Map(
      [
        result('hypothesis', 70),
        result('lab', 80),
        result('genomics', 90),
      ].map((r) => [r.agentId, r] as const)
    )

    const differential = buildConsensusDifferential(
      results.get('hypothesis' as AgentId)!,
      results,
      [],
      extendedRegistry
    )

    expect(differential).toHaveLength(1)
    const weights = differential[0]!.consensusComputation!.agentWeights
    expect(weights).toHaveProperty('genomics')
    expect(differential[0]!.consensusComputation!.agentScores).toHaveProperty('genomics', 90)
    // normalized over completed agents only
    const total = Object.values(weights).reduce((a, b) => a + b, 0)
    expect(total).toBeCloseTo(1.0, 5)
  })

  it('normalizes weights over completed agents only (partial runs stay valid)', () => {
    const results = new Map(
      [result('hypothesis', 60), result('lab', 80)].map((r) => [r.agentId, r] as const)
    )

    const differential = buildConsensusDifferential(
      results.get('hypothesis' as AgentId)!,
      results,
      []
    )

    const weights = differential[0]!.consensusComputation!.agentWeights
    expect(Object.keys(weights).sort()).toEqual(['hypothesis', 'lab'])
    const total = Object.values(weights).reduce((a, b) => a + b, 0)
    expect(total).toBeCloseTo(1.0, 5)
    // hypothesis 0.3 and lab 0.25 → normalized ≈ 0.545 / 0.455
    expect(weights.hypothesis).toBeCloseTo(0.3 / 0.55, 5)
    expect(weights.lab).toBeCloseTo(0.25 / 0.55, 5)
  })

  it('excludes errored agents from the weight map', () => {
    const results = new Map(
      [result('hypothesis', 60), result('lab', 80), result('imaging', 0, 'error')].map(
        (r) => [r.agentId, r] as const
      )
    )

    const differential = buildConsensusDifferential(
      results.get('hypothesis' as AgentId)!,
      results,
      []
    )

    expect(differential[0]!.consensusComputation!.agentWeights).not.toHaveProperty('imaging')
  })
})
