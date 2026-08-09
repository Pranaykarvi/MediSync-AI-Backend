import { callLLMJson } from './helpers'
import type { BlackboardContext } from './blackboard'
import type { AgentId } from '../types/agent'
import type { CaseConflict } from '../types/case'
import type { AgentContext, AgentResult } from './types'

export interface DebateTranscriptEntry {
  speaker: AgentId | 'arbiter'
  role: 'claim' | 'rebuttal' | 'resolution'
  text: string
  at: string
}

export interface DebateResult extends CaseConflict {
  agent1Rebuttal?: string
  agent2Rebuttal?: string
  debateTranscript: DebateTranscriptEntry[]
  /** Which side the arbiter favored, when an LLM arbiter ran. */
  winner?: 'agent1' | 'agent2' | 'tie'
  /**
   * Confidence multiplier delta applied to the losing agent's output
   * (between -0.2 and 0.0). Consumed by the orchestrator before consensus.
   */
  confidenceAdjustment?: number
  losingAgentId?: AgentId
}

const AGENT_LABELS: Record<AgentId, string> = {
  nlp: 'NLP',
  hypothesis: 'Hypothesis',
  lab: 'Lab',
  drug: 'Drug',
  temporal: 'Temporal',
  evidence: 'Evidence',
  imaging: 'Imaging',
  epidemiological: 'Epidemiological',
}

async function callAgentWithCounterEvidence(
  agentId: AgentId,
  counterClaim: string,
  ctx: BlackboardContext
): Promise<string> {
  const prior = ctx.read<AgentResult>(`agent:${agentId}`)
  const agentContext = ctx.read<AgentContext>('agent_context')

  const llm = await callLLMJson(
    `You are the ${AGENT_LABELS[agentId]} clinical AI agent. Another agent has raised counter-evidence against your prior finding. Either revise your position with specific clinical reasoning, or defend your original conclusion. Respond as JSON: { "rebuttal": "your response in 2-4 sentences" }`,
    JSON.stringify({
      your_prior_summary: prior?.summary,
      your_prior_output: prior?.rawOutput,
      counter_claim: counterClaim,
      chief_complaint: agentContext?.chiefComplaint,
      clinical_notes: agentContext?.clinicalNotes?.slice(0, 500),
    })
  )

  if (llm?.rebuttal && typeof llm.rebuttal === 'string') {
    return llm.rebuttal
  }

  return (
    prior?.summary
      ? `Maintaining prior position (${prior.summary}) given available evidence.`
      : 'Insufficient prior output to revise position; holding initial assessment.'
  )
}

interface Arbitration {
  resolution: string
  resolved: boolean
  winner?: 'agent1' | 'agent2' | 'tie'
  confidenceAdjustment?: number
  losingAgentId?: AgentId
}

/**
 * Deterministic keyword-based arbiter — used as a fallback when no LLM arbiter
 * is available (e.g. OpenAI unconfigured, offline, or rate-limited).
 */
function arbitrateHeuristic(params: {
  conflict: CaseConflict
  rebuttalA: string
  rebuttalB: string
}): Arbitration {
  const { conflict, rebuttalA, rebuttalB } = params
  const concedes = /revise|reconsider|lower confidence|withdraw|concede|agree/i
  const aConcedes = concedes.test(rebuttalA)
  const bConcedes = concedes.test(rebuttalB)

  if (aConcedes && !bConcedes) {
    return {
      resolved: true,
      winner: 'agent2',
      losingAgentId: conflict.agent1Id as AgentId,
      confidenceAdjustment: -0.1,
      resolution: `${AGENT_LABELS[conflict.agent2Id as AgentId]} position accepted after debate; ${AGENT_LABELS[conflict.agent1Id as AgentId]} revised.`,
    }
  }
  if (bConcedes && !aConcedes) {
    return {
      resolved: true,
      winner: 'agent1',
      losingAgentId: conflict.agent2Id as AgentId,
      confidenceAdjustment: -0.1,
      resolution: `${AGENT_LABELS[conflict.agent1Id as AgentId]} position accepted after debate; ${AGENT_LABELS[conflict.agent2Id as AgentId]} revised.`,
    }
  }
  if (aConcedes && bConcedes) {
    return {
      resolved: true,
      winner: 'tie',
      resolution: 'Both agents revised positions; manual clinical review recommended.',
    }
  }

  return {
    resolved: false,
    resolution:
      'Debate unresolved after one exchange — applying 10% confidence reduction and flagging low consensus.',
  }
}

/**
 * LLM-backed neutral arbiter. Weighs both agents' clinical reasoning and
 * returns a winner plus a small confidence adjustment for the losing agent.
 * Falls back to the deterministic heuristic if the LLM is unavailable or
 * returns an unparseable verdict.
 */
async function arbitrate(params: {
  conflict: CaseConflict
  rebuttalA: string
  rebuttalB: string
}): Promise<Arbitration> {
  const { conflict, rebuttalA, rebuttalB } = params
  const agentA = conflict.agent1Id as AgentId
  const agentB = conflict.agent2Id as AgentId

  const verdict = await callLLMJson(
    'You are a neutral medical arbiter evaluating a disagreement between two clinical AI agents. Judge only which side has the stronger clinical reasoning. Respond as JSON: { "winner": "A" | "B" | "tie", "rationale": "1-2 sentences", "confidence_adjustment": number between -0.2 and 0.0 }. confidence_adjustment is the penalty applied to the LOSING agent (0.0 for a tie).',
    JSON.stringify({
      agent_a: AGENT_LABELS[agentA],
      agent_a_position: conflict.agent1Claim,
      agent_a_rebuttal: rebuttalA,
      agent_b: AGENT_LABELS[agentB],
      agent_b_position: conflict.agent2Claim,
      agent_b_rebuttal: rebuttalB,
      conflict_type: conflict.conflictType,
    })
  )

  const rawWinner =
    typeof verdict?.winner === 'string' ? verdict.winner.trim().toUpperCase() : null
  if (!rawWinner || !['A', 'B', 'TIE'].includes(rawWinner)) {
    return arbitrateHeuristic(params)
  }

  const rationale =
    typeof verdict?.rationale === 'string' && verdict.rationale.trim().length > 0
      ? verdict.rationale.trim()
      : 'Arbiter reviewed both positions.'
  // Clamp adjustment into the allowed [-0.2, 0.0] band.
  const adjustmentRaw = Number(verdict?.confidence_adjustment ?? 0)
  const confidenceAdjustment = Number.isFinite(adjustmentRaw)
    ? Math.max(-0.2, Math.min(0, adjustmentRaw))
    : 0

  if (rawWinner === 'TIE') {
    return {
      resolved: true,
      winner: 'tie',
      confidenceAdjustment: 0,
      resolution: `Arbiter: neither side is clearly stronger — ${rationale}`,
    }
  }

  const winner = rawWinner === 'A' ? 'agent1' : 'agent2'
  const losingAgentId = rawWinner === 'A' ? agentB : agentA
  const winningLabel = rawWinner === 'A' ? AGENT_LABELS[agentA] : AGENT_LABELS[agentB]
  return {
    resolved: true,
    winner,
    losingAgentId,
    confidenceAdjustment,
    resolution: `Arbiter favored ${winningLabel}: ${rationale} (losing agent confidence adjusted by ${confidenceAdjustment}).`,
  }
}

function buildTranscript(
  conflict: CaseConflict,
  rebuttalA: string,
  rebuttalB: string,
  resolution: string
): DebateTranscriptEntry[] {
  const now = new Date().toISOString()
  return [
    {
      speaker: conflict.agent1Id as AgentId,
      role: 'claim',
      text: conflict.agent1Claim,
      at: now,
    },
    {
      speaker: conflict.agent2Id as AgentId,
      role: 'claim',
      text: conflict.agent2Claim,
      at: now,
    },
    {
      speaker: conflict.agent1Id as AgentId,
      role: 'rebuttal',
      text: rebuttalA,
      at: now,
    },
    {
      speaker: conflict.agent2Id as AgentId,
      role: 'rebuttal',
      text: rebuttalB,
      at: now,
    },
    {
      speaker: 'arbiter',
      role: 'resolution',
      text: resolution,
      at: now,
    },
  ]
}

/** Single-round debate only — no recursion, no multi-round loops. */
export async function runDebate(
  conflict: CaseConflict,
  ctx: BlackboardContext
): Promise<DebateResult> {
  const agentA = conflict.agent1Id as AgentId
  const agentB = conflict.agent2Id as AgentId

  const [rebuttalA, rebuttalB] = await Promise.all([
    callAgentWithCounterEvidence(agentA, conflict.agent2Claim, ctx),
    callAgentWithCounterEvidence(agentB, conflict.agent1Claim, ctx),
  ])

  const { resolution, resolved, winner, confidenceAdjustment, losingAgentId } =
    await arbitrate({ conflict, rebuttalA, rebuttalB })
  const debateTranscript = buildTranscript(conflict, rebuttalA, rebuttalB, resolution)

  return {
    ...conflict,
    agent1Rebuttal: rebuttalA,
    agent2Rebuttal: rebuttalB,
    debateTranscript,
    resolution,
    resolvedByOrchestrator: resolved,
    winner,
    confidenceAdjustment,
    losingAgentId,
  }
}

export async function runDebatesForConflicts(
  conflicts: CaseConflict[],
  ctx: BlackboardContext
): Promise<DebateResult[]> {
  const results: DebateResult[] = []
  for (const conflict of conflicts) {
    results.push(await runDebate(conflict, ctx))
  }
  return results
}

export function debateSummary(conflict: DebateResult): string {
  const a = AGENT_LABELS[conflict.agent1Id as AgentId]
  const b = AGENT_LABELS[conflict.agent2Id as AgentId]
  const topic = conflict.conflictType.replace(/_/g, ' ')
  if (conflict.resolvedByOrchestrator) {
    return `${a} and ${b} agents disagreed on ${topic} — resolved after one exchange`
  }
  return `${a} and ${b} agents disagreed on ${topic} — unresolved after one exchange; low consensus flagged`
}
