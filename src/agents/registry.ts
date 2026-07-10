import { env } from '../config/env'
import type { AgentId } from '../types/agent'
import { runDrugAgent } from './drugAgent'
import { runEpidemiologicalAgent } from './epidemiologicalAgent'
import { runEvidenceAgent } from './evidenceAgent'
import { runHypothesisAgent } from './hypothesisAgent'
import { runImagingAgent } from './imagingAgent'
import { runLabAgent } from './labAgent'
import { runNlpAgent } from './nlpAgent'
import { runTemporalAgent } from './temporalAgent'
import type { BlackboardContext } from './blackboard'
import type { AgentContext, AgentResult } from './types'
import { errorResult } from './helpers'

export interface AgentDefinition {
  id: AgentId
  dependsOn: AgentId[]
  timeoutMs: number
  run(ctx: BlackboardContext): Promise<AgentResult>
  fallback(ctx: BlackboardContext): AgentResult
}

const DEFAULT_TIMEOUT = Math.min(env.PIPELINE_TIMEOUT_MS, 45_000)

function readAgentContext(ctx: BlackboardContext): AgentContext {
  const agentContext = ctx.read<AgentContext>('agent_context')
  if (!agentContext) {
    throw new Error('agent_context missing from blackboard')
  }
  return agentContext
}

function readAgentResult(ctx: BlackboardContext, id: AgentId): AgentResult | undefined {
  return ctx.read<AgentResult>(`agent:${id}`)
}

function fallbackFor(id: AgentId): AgentResult {
  return errorResult(id, 'Agent failed', 0)
}

export const agentRegistry: Record<AgentId, AgentDefinition> = {
  nlp: {
    id: 'nlp',
    dependsOn: [],
    timeoutMs: DEFAULT_TIMEOUT,
    async run(ctx) {
      return runNlpAgent(readAgentContext(ctx))
    },
    fallback(_ctx) {
      return fallbackFor('nlp')
    },
  },
  hypothesis: {
    id: 'hypothesis',
    dependsOn: ['nlp'],
    timeoutMs: DEFAULT_TIMEOUT,
    async run(ctx) {
      const nlp = readAgentResult(ctx, 'nlp')
      return runHypothesisAgent(readAgentContext(ctx), nlp)
    },
    fallback(_ctx) {
      return fallbackFor('hypothesis')
    },
  },
  lab: {
    id: 'lab',
    dependsOn: ['nlp'],
    timeoutMs: DEFAULT_TIMEOUT,
    async run(ctx) {
      return runLabAgent(readAgentContext(ctx), null)
    },
    fallback(_ctx) {
      return fallbackFor('lab')
    },
  },
  temporal: {
    id: 'temporal',
    dependsOn: ['nlp'],
    timeoutMs: DEFAULT_TIMEOUT,
    async run(ctx) {
      return runTemporalAgent(readAgentContext(ctx))
    },
    fallback(_ctx) {
      return fallbackFor('temporal')
    },
  },
  epidemiological: {
    id: 'epidemiological',
    dependsOn: ['nlp'],
    timeoutMs: DEFAULT_TIMEOUT,
    async run(ctx) {
      return runEpidemiologicalAgent(readAgentContext(ctx))
    },
    fallback(_ctx) {
      return fallbackFor('epidemiological')
    },
  },
  drug: {
    id: 'drug',
    dependsOn: ['hypothesis'],
    timeoutMs: DEFAULT_TIMEOUT,
    async run(ctx) {
      const hypothesis = readAgentResult(ctx, 'hypothesis') ?? fallbackFor('hypothesis')
      return runDrugAgent(readAgentContext(ctx), hypothesis)
    },
    fallback(_ctx) {
      return fallbackFor('drug')
    },
  },
  evidence: {
    id: 'evidence',
    dependsOn: ['hypothesis'],
    timeoutMs: DEFAULT_TIMEOUT,
    async run(ctx) {
      const hypothesis = readAgentResult(ctx, 'hypothesis') ?? fallbackFor('hypothesis')
      return runEvidenceAgent(readAgentContext(ctx), hypothesis)
    },
    fallback(_ctx) {
      return fallbackFor('evidence')
    },
  },
  imaging: {
    id: 'imaging',
    dependsOn: ['hypothesis'],
    timeoutMs: DEFAULT_TIMEOUT,
    async run(ctx) {
      const hypothesis = readAgentResult(ctx, 'hypothesis') ?? fallbackFor('hypothesis')
      return runImagingAgent(readAgentContext(ctx), hypothesis)
    },
    fallback(_ctx) {
      return fallbackFor('imaging')
    },
  },
}

export function buildExecutionWaves(
  registry: Record<AgentId, AgentDefinition> = agentRegistry
): AgentId[][] {
  const ids = Object.keys(registry) as AgentId[]
  const waves: AgentId[][] = []
  const completed = new Set<AgentId>()

  while (completed.size < ids.length) {
    const wave = ids.filter(
      (id) =>
        !completed.has(id) &&
        registry[id].dependsOn.every((dep) => completed.has(dep))
    )
    if (wave.length === 0) {
      throw new Error('Circular dependency detected in agent registry')
    }
    waves.push(wave)
    for (const id of wave) completed.add(id)
  }

  return waves
}

async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error('Agent timeout')), timeoutMs)
    ),
  ])
}

export async function executeAgent(
  definition: AgentDefinition,
  board: BlackboardContext
): Promise<AgentResult> {
  try {
    const result = await runWithTimeout(definition.run(board), definition.timeoutMs)
    board.write(`agent:${definition.id}`, result, definition.id)
    if (definition.id === 'hypothesis' && result.rawOutput.hypotheses) {
      board.write('differential_candidates', result.rawOutput.hypotheses, definition.id)
    }
    return result
  } catch {
    const fallback = definition.fallback(board)
    board.write(`agent:${definition.id}`, fallback, definition.id)
    return fallback
  }
}

export async function runRegistryPipeline(
  board: BlackboardContext,
  skipAgents: Set<AgentId> = new Set(),
  onWaveComplete?: (wave: AgentId[]) => void | Promise<void>
): Promise<Map<AgentId, AgentResult>> {
  const results = new Map<AgentId, AgentResult>()
  const waves = buildExecutionWaves()

  for (const wave of waves) {
    const toRun = wave.filter((id) => !skipAgents.has(id))
    const skipped = wave.filter((id) => skipAgents.has(id))

    for (const id of skipped) {
      const existing = board.read<AgentResult>(`agent:${id}`)
      if (existing) results.set(id, existing)
    }

    const settled = await Promise.allSettled(
      toRun.map((id) => executeAgent(agentRegistry[id], board))
    )

    for (let i = 0; i < toRun.length; i++) {
      const id = toRun[i]!
      const outcome = settled[i]!
      if (outcome.status === 'fulfilled') {
        results.set(id, outcome.value)
      } else {
        const fallback = agentRegistry[id].fallback(board)
        board.write(`agent:${id}`, fallback, id)
        results.set(id, fallback)
      }
    }

    if (onWaveComplete) {
      await onWaveComplete(wave)
    }
  }

  return results
}
