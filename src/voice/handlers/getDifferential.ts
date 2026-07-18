import * as auditService from '../../services/auditService'
import type { SessionContext } from '../types'
import { ADVISORY_STATEMENT, requireAssignedCase } from './shared'

export interface GetDifferentialInput {
  caseId: string
  topN?: number
}

/**
 * Doctor Line: ranked differential from the agent pipeline, formatted for
 * voice. Reads the case's differential JSONB (the live store — the normalized
 * diagnosis_candidates table is reporting-only), verifies assignment first,
 * and always ends with the advisory statement.
 */
export async function getDifferentialHandler(
  input: GetDifferentialInput,
  ctx: SessionContext
): Promise<string> {
  const gate = await requireAssignedCase(
    input.caseId,
    ctx,
    'unauthorized_differential_access_attempt'
  )
  if (!gate.ok) return gate.denial
  const { caseData } = gate

  if (caseData.pipelineStatus === 'running') {
    return 'The AI analysis is still running for this case. Please try again in a moment.'
  }
  if (caseData.pipelineStatus === 'idle') {
    return 'The AI analysis has not been triggered for this case yet. You can start it from the case workspace.'
  }

  const limit = Math.min(Math.max(1, Math.round(input.topN ?? 3)), 5)
  const candidates = (caseData.differential ?? []).slice(0, limit)

  if (candidates.length === 0) {
    return 'No differential diagnosis is available for this case yet. The pipeline may not have completed.'
  }

  const lines: string[] = []
  lines.push(`Here are the top ${candidates.length} diagnoses from the AI pipeline:`)

  for (const candidate of candidates) {
    // Confidence is stored as a 0–1 fraction
    const confidence = Math.round(Number(candidate.confidence ?? 0) * 100)
    const agreement = candidate.agentAgreementScore
      ? ` — ${Math.round(Number(candidate.agentAgreementScore) * 100)}% agent consensus`
      : ''
    const decision =
      candidate.doctorDecision && candidate.doctorDecision !== 'pending'
        ? ` — you have marked this as ${candidate.doctorDecision}`
        : ''

    lines.push(
      `Number ${candidate.rank}: ${candidate.diagnosisName}, ICD ${candidate.icdCode || 'unavailable'}. Confidence ${confidence}%${agreement}${decision}.`
    )

    const evidence = candidate.supportingEvidence ?? []
    if (evidence.length > 0 && evidence[0]?.excerpt) {
      lines.push(`Key support: ${evidence[0].excerpt}`)
    }

    const against = candidate.contradictingFactors ?? []
    if (against.length > 0 && against[0]) {
      lines.push(`Against: ${against[0]}`)
    }
  }

  const tests = candidates[0]?.recommendedTests ?? []
  if (tests.length > 0) {
    lines.push(
      `Recommended confirmatory tests for the top candidate: ${tests.slice(0, 3).join(', ')}.`
    )
  }

  lines.push(ADVISORY_STATEMENT)

  await auditService.log({
    actorId: ctx.actorId ?? 'unknown',
    actionType: 'differential_accessed_via_voice',
    entityType: 'case',
    entityId: input.caseId,
    description: 'Doctor accessed differential via Doctor Line voice agent',
    organizationId: ctx.organizationId,
  })

  return lines.join(' ')
}
