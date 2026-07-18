import * as auditService from '../../services/auditService'
import type { SessionContext } from '../types'
import type { CaseConflict } from '../../types/case'
import { ADVISORY_STATEMENT, requireAssignedCase } from './shared'

export interface GetAgentConsensusDetailInput {
  caseId: string
  focusDiagnosis?: string
}

const AGENT_NAMES: Record<string, string> = {
  nlp: 'Clinical NLP Agent',
  hypothesis: 'Hypothesis Agent',
  lab: 'Lab Correlation Agent',
  drug: 'Drug Safety Agent',
  temporal: 'Temporal History Agent',
  evidence: 'Evidence Retrieval Agent',
  imaging: 'Imaging Agent',
  epidemiological: 'Epidemiological Agent',
}

/**
 * Doctor Line: transparency layer — how the 8 agents voted, per-agent
 * confidence, conflicts and their resolutions, and the overall weighted
 * consensus score. Reads the case's agentOutputs / conflicts JSONB and the
 * interAgentAgreement column (stored as a 0–1 fraction).
 */
export async function getAgentConsensusDetailHandler(
  input: GetAgentConsensusDetailInput,
  ctx: SessionContext
): Promise<string> {
  const gate = await requireAssignedCase(
    input.caseId,
    ctx,
    'unauthorized_consensus_access_attempt'
  )
  if (!gate.ok) return gate.denial
  const { caseData } = gate

  const agentOutputs = caseData.agentOutputs ?? []
  if (agentOutputs.length === 0) {
    return 'No agent outputs are available for this case. The pipeline may not have run yet.'
  }

  const row = caseData as {
    interAgentAgreement?: number
    interAgentAgreementScore?: number
    agentConflicts?: CaseConflict[]
    conflicts?: CaseConflict[]
  }
  const conflicts: CaseConflict[] = row.conflicts?.length
    ? row.conflicts
    : (row.agentConflicts ?? [])

  const agreementRaw = row.interAgentAgreementScore ?? row.interAgentAgreement
  const agreementScore =
    agreementRaw != null
      ? Math.round(Number(agreementRaw) * (Number(agreementRaw) <= 1 ? 100 : 1))
      : null

  const lines: string[] = []

  if (agreementScore !== null) {
    const consensusQuality =
      agreementScore >= 80 ? 'strong' : agreementScore >= 60 ? 'moderate' : 'low'
    lines.push(
      `Overall agent consensus for this case: ${agreementScore}% — ${consensusQuality} agreement across the pipeline.`
    )
  }

  const complete = agentOutputs.filter((a) => a.status === 'complete')
  const failed = agentOutputs.filter((a) => a.status === 'error')
  const running = agentOutputs.filter((a) => a.status === 'running' || a.status === 'queued')

  lines.push(`${complete.length} of ${agentOutputs.length} agents completed successfully.`)

  if (failed.length > 0) {
    const failedNames = failed.map((a) => AGENT_NAMES[a.agentId] ?? a.agentId).join(', ')
    lines.push(
      `${failed.length} agent${failed.length > 1 ? 's' : ''} encountered errors: ${failedNames}.`
    )
  }
  if (running.length > 0) {
    lines.push(`${running.length} agent${running.length > 1 ? 's are' : ' is'} still running.`)
  }

  // Per-agent confidence breakdown, highest first. Agent confidence is stored
  // on a 0–100 scale; guard for legacy 0–1 fractions.
  const completedWithConfidence = complete
    .filter((a) => a.confidence != null)
    .sort((a, b) => Number(b.confidence) - Number(a.confidence))

  if (completedWithConfidence.length > 0) {
    lines.push('Agent confidence scores:')
    for (const agent of completedWithConfidence) {
      const name = AGENT_NAMES[agent.agentId] ?? agent.agentId
      const raw = Number(agent.confidence)
      const conf = Math.round(raw <= 1 ? raw * 100 : raw)
      const durationText = agent.durationMs
        ? `completed in ${(agent.durationMs / 1000).toFixed(1)} seconds`
        : 'duration not recorded'
      lines.push(`${name}: ${conf}% confidence — ${durationText}.`)
    }
  }

  // Conflicts — the transparency core. At most 3 read aloud.
  if (conflicts.length > 0) {
    const relevantConflicts = input.focusDiagnosis
      ? conflicts.filter((c) => {
          const focus = input.focusDiagnosis!.toLowerCase()
          return (
            c.agent1Claim.toLowerCase().includes(focus) ||
            c.agent2Claim.toLowerCase().includes(focus)
          )
        })
      : conflicts

    if (relevantConflicts.length > 0) {
      lines.push(
        `${relevantConflicts.length} agent conflict${relevantConflicts.length > 1 ? 's' : ''} detected and resolved:`
      )
      for (const conflict of relevantConflicts.slice(0, 3)) {
        const a1 = AGENT_NAMES[conflict.agent1Id] ?? conflict.agent1Id
        const a2 = AGENT_NAMES[conflict.agent2Id] ?? conflict.agent2Id
        const resolved = conflict.resolvedByOrchestrator
          ? `Resolved by orchestrator: ${conflict.resolution || 'consensus weighted scoring applied'}`
          : 'Unresolved — a confidence penalty was applied to affected candidates'
        lines.push(`${a1} versus ${a2}: ${conflict.conflictType}. ${resolved}.`)
      }
      if (relevantConflicts.length > 3) {
        const remaining = relevantConflicts.length - 3
        lines.push(
          `${remaining} additional conflict${remaining > 1 ? 's' : ''} visible in the case workspace.`
        )
      }
    } else if (input.focusDiagnosis) {
      lines.push(`No specific conflicts found related to ${input.focusDiagnosis}.`)
    }
  } else {
    lines.push('No agent conflicts were detected — all agents produced consistent outputs.')
  }

  // Which agents referenced the focus diagnosis in their summaries
  if (input.focusDiagnosis) {
    const focusLower = input.focusDiagnosis.toLowerCase()
    const supportingAgents = complete.filter((a) =>
      a.summary?.toLowerCase().includes(focusLower)
    )
    if (supportingAgents.length > 0) {
      const names = supportingAgents.map((a) => AGENT_NAMES[a.agentId] ?? a.agentId).join(', ')
      lines.push(
        `Agents that specifically referenced ${input.focusDiagnosis} in their output: ${names}.`
      )
    }
  }

  lines.push(ADVISORY_STATEMENT)

  await auditService.log({
    actorId: ctx.actorId ?? 'unknown',
    actionType: 'agent_consensus_accessed_via_voice',
    entityType: 'case',
    entityId: input.caseId,
    description: 'Doctor accessed agent consensus detail via Doctor Line',
    organizationId: ctx.organizationId,
    metadata: {
      focusDiagnosis: input.focusDiagnosis ?? 'all',
      agentCount: agentOutputs.length,
      conflictCount: conflicts.length,
      agreementScore,
    },
  })

  return lines.join(' ')
}
