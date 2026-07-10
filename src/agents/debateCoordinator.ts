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

function arbitrate(params: {
  conflict: CaseConflict
  rebuttalA: string
  rebuttalB: string
}): { resolution: string; resolved: boolean } {
  const { conflict, rebuttalA, rebuttalB } = params
  const aConcedes = /revise|reconsider|lower confidence|withdraw/i.test(rebuttalA)
  const bConcedes = /revise|reconsider|lower confidence|withdraw/i.test(rebuttalB)

  if (aConcedes && !bConcedes) {
    return {
      resolved: true,
      resolution: `${AGENT_LABELS[conflict.agent2Id as AgentId]} position accepted after debate; ${AGENT_LABELS[conflict.agent1Id as AgentId]} revised.`,
    }
  }
  if (bConcedes && !aConcedes) {
    return {
      resolved: true,
      resolution: `${AGENT_LABELS[conflict.agent1Id as AgentId]} position accepted after debate; ${AGENT_LABELS[conflict.agent2Id as AgentId]} revised.`,
    }
  }
  if (aConcedes && bConcedes) {
    return {
      resolved: true,
      resolution: 'Both agents revised positions; manual clinical review recommended.',
    }
  }

  return {
    resolved: false,
    resolution:
      'Debate unresolved after one exchange — applying 10% confidence reduction and flagging low consensus.',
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

  const { resolution, resolved } = arbitrate({ conflict, rebuttalA, rebuttalB })
  const debateTranscript = buildTranscript(conflict, rebuttalA, rebuttalB, resolution)

  return {
    ...conflict,
    agent1Rebuttal: rebuttalA,
    agent2Rebuttal: rebuttalB,
    debateTranscript,
    resolution,
    resolvedByOrchestrator: resolved,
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
