import * as auditService from '../../services/auditService'
import type { SessionContext } from '../types'
import { ADVISORY_STATEMENT, requireAssignedCase } from './shared'

export interface GetEvidenceSummaryInput {
  caseId: string
  diagnosisName?: string
  topic?: string
}

interface EvidenceEntry {
  source: string
  sourceType?: string
  qualityLevel?: string
  excerpt: string
  diagnosisName?: string
  url?: string
}

const QUALITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 }

function isEvidenceEntry(value: unknown): value is EvidenceEntry {
  return (
    typeof value === 'object' &&
    value !== null &&
    'source' in value &&
    'excerpt' in value
  )
}

/**
 * Extract evidence items from the Evidence Agent's rawOutput. Handles every
 * shape the agent has stored over time:
 *  - { evidence_by_diagnosis: Record<diagnosisName, EvidenceEntry[]> } (current)
 *  - { hypotheses: [{ diagnosisName, evidence: EvidenceEntry[] }] }
 *  - { evidence: EvidenceEntry[] }
 */
function extractEvidence(rawOutput: Record<string, unknown>): EvidenceEntry[] {
  const items: EvidenceEntry[] = []

  const byDiagnosis = rawOutput.evidence_by_diagnosis
  if (byDiagnosis && typeof byDiagnosis === 'object' && !Array.isArray(byDiagnosis)) {
    for (const [diagnosisName, entries] of Object.entries(
      byDiagnosis as Record<string, unknown>
    )) {
      if (Array.isArray(entries)) {
        for (const entry of entries) {
          if (isEvidenceEntry(entry)) items.push({ ...entry, diagnosisName })
        }
      }
    }
    if (items.length > 0) return items
  }

  const hypotheses = rawOutput.hypotheses
  if (Array.isArray(hypotheses)) {
    for (const hypo of hypotheses) {
      if (typeof hypo === 'object' && hypo !== null && Array.isArray((hypo as { evidence?: unknown[] }).evidence)) {
        const h = hypo as { diagnosisName?: string; evidence: unknown[] }
        for (const entry of h.evidence) {
          if (isEvidenceEntry(entry)) items.push({ ...entry, diagnosisName: h.diagnosisName })
        }
      }
    }
    if (items.length > 0) return items
  }

  if (Array.isArray(rawOutput.evidence)) {
    for (const entry of rawOutput.evidence) {
      if (isEvidenceEntry(entry)) items.push(entry)
    }
  }

  return items
}

function buildEvidenceFallbackResponse(
  summary: string,
  diagnosisName?: string,
  topic?: string
): string {
  const label = diagnosisName ? ` for ${diagnosisName}` : topic ? ` on ${topic}` : ''
  return `Evidence summary${label}: ${summary} ${ADVISORY_STATEMENT}`
}

/**
 * Doctor Line: verbal summary of the Evidence Agent's literature retrieval —
 * highest-quality items first, at most 4 read aloud, optionally filtered by
 * diagnosis or clinical topic. Reads the case's agentOutputs JSONB (the live
 * store — the normalized agent_outputs table is reporting-only).
 */
export async function getEvidenceSummaryHandler(
  input: GetEvidenceSummaryInput,
  ctx: SessionContext
): Promise<string> {
  const gate = await requireAssignedCase(
    input.caseId,
    ctx,
    'unauthorized_evidence_access_attempt'
  )
  if (!gate.ok) return gate.denial
  const { caseData } = gate

  const evidenceOutput = (caseData.agentOutputs ?? []).find((a) => a.agentId === 'evidence')

  if (!evidenceOutput) {
    return 'The evidence retrieval agent has not run for this case yet. You can trigger a full re-analysis from the case workspace, or I can trigger it now — just say "re-analyse this case".'
  }
  if (evidenceOutput.status !== 'complete') {
    return `The evidence agent is currently ${evidenceOutput.status} for this case. Please try again in a moment.`
  }

  const rawOutput = (evidenceOutput.rawOutput ?? {}) as Record<string, unknown>
  let allEvidence = extractEvidence(rawOutput)

  if (allEvidence.length === 0) {
    if (evidenceOutput.summary) {
      return buildEvidenceFallbackResponse(
        evidenceOutput.summary,
        input.diagnosisName,
        input.topic
      )
    }
    return `No specific evidence items were retrieved for this case. The evidence agent completed but found no relevant literature. ${ADVISORY_STATEMENT}`
  }

  // Filter by diagnosis, falling back to everything if the filter empties the set
  if (input.diagnosisName) {
    const lower = input.diagnosisName.toLowerCase()
    const filtered = allEvidence.filter((e) =>
      e.diagnosisName?.toLowerCase().includes(lower)
    )
    if (filtered.length > 0) allEvidence = filtered
  }

  // Filter by topic keyword on the excerpt, same fallback rule
  if (input.topic) {
    const topicLower = input.topic.toLowerCase()
    const filtered = allEvidence.filter((e) => e.excerpt.toLowerCase().includes(topicLower))
    if (filtered.length > 0) allEvidence = filtered
  }

  allEvidence.sort(
    (a, b) =>
      (QUALITY_ORDER[a.qualityLevel ?? 'low'] ?? 2) -
      (QUALITY_ORDER[b.qualityLevel ?? 'low'] ?? 2)
  )

  const topItems = allEvidence.slice(0, 4)
  const diagLabel = input.diagnosisName ? ` for ${input.diagnosisName}` : ''
  const topicLabel = input.topic ? ` on ${input.topic}` : ''

  const lines: string[] = []
  lines.push(
    `Evidence summary${diagLabel}${topicLabel} — ${topItems.length} relevant ${topItems.length === 1 ? 'item' : 'items'} from the literature:`
  )

  for (const item of topItems) {
    const quality =
      item.qualityLevel === 'high'
        ? 'high-quality evidence'
        : item.qualityLevel === 'medium'
          ? 'moderate evidence'
          : 'low-level evidence'
    lines.push(`From ${item.source} — ${quality}: ${item.excerpt}`)
  }

  if (allEvidence.length > 4) {
    lines.push(
      `There are ${allEvidence.length - 4} additional evidence items available in the case workspace.`
    )
  }

  lines.push(ADVISORY_STATEMENT)

  await auditService.log({
    actorId: ctx.actorId ?? 'unknown',
    actionType: 'evidence_summary_accessed_via_voice',
    entityType: 'case',
    entityId: input.caseId,
    description: 'Doctor accessed evidence summary via Doctor Line',
    organizationId: ctx.organizationId,
    metadata: {
      diagnosisName: input.diagnosisName ?? 'all',
      topic: input.topic ?? 'all',
      itemCount: topItems.length,
    },
  })

  return lines.join(' ')
}
