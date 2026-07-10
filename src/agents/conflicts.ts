import type { CaseConflict } from '../types/case'
import type { AgentResult } from './types'

function normalizeDiagnosisKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '_')
}

function labScoreForDiagnosis(
  diagnosisName: string,
  scores: Record<string, number>
): number | undefined {
  const key = normalizeDiagnosisKey(diagnosisName)
  if (scores[key] !== undefined) return scores[key]
  const icdKey = Object.keys(scores).find((k) => k.includes(key.slice(0, 4)))
  if (icdKey) return scores[icdKey]
  const values = Object.values(scores)
  if (values.length === 0) return undefined
  return values.reduce((a, b) => a + b, 0) / values.length
}

export function detectConflicts(
  hypothesis: AgentResult,
  lab: AgentResult,
  temporal?: AgentResult
): CaseConflict[] {
  const conflicts: CaseConflict[] = []
  const hypotheses =
    (hypothesis.rawOutput.hypotheses as Array<{ diagnosisName: string; confidence: number }>) ?? []
  const top = hypotheses[0]
  const labScores = (lab.rawOutput.compatibility_scores as Record<string, number>) ?? {}
  const labValues = Object.values(labScores)
  const labAvg =
    labValues.length > 0 ? labValues.reduce((a, b) => a + b, 0) / labValues.length : 70

  if (top && top.confidence - labAvg > 30) {
    conflicts.push({
      id: `CONF-${Date.now()}-1`,
      agent1Id: 'hypothesis',
      agent2Id: 'lab',
      conflictType: 'confidence_mismatch',
      agent1Claim: `${top.diagnosisName} ranked #1 at ${top.confidence}% confidence`,
      agent2Claim: `Lab compatibility average ${labAvg.toFixed(0)}% suggests weaker support`,
      resolution: 'Pending agent debate — confidence may be reduced by 10% if unresolved',
      resolvedByOrchestrator: false,
    })
  }

  if (top) {
    const topLabScore = labScoreForDiagnosis(top.diagnosisName, labScores) ?? labAvg
    if (topLabScore < 50) {
      const duplicate = conflicts.some(
        (c) => c.agent1Id === 'hypothesis' && c.agent2Id === 'lab'
      )
      if (!duplicate) {
        conflicts.push({
          id: `CONF-${Date.now()}-2`,
          agent1Id: 'hypothesis',
          agent2Id: 'lab',
          conflictType: 'lab_low_compatibility',
          agent1Claim: `${top.diagnosisName} ranked #1 at ${top.confidence}% confidence`,
          agent2Claim: `Lab compatibility for top diagnosis is only ${topLabScore.toFixed(0)}%`,
          resolution: 'Pending agent debate — confirmatory labs recommended',
          resolvedByOrchestrator: false,
        })
      }
    }
  }

  if (top && temporal?.status === 'complete') {
    const adverse =
      (temporal.rawOutput.suggested_adverse_effect as string | undefined) ??
      (temporal.rawOutput.adverse_effect_diagnosis as string | undefined)
    if (adverse) {
      const inList = hypotheses.some((h) =>
        h.diagnosisName.toLowerCase().includes(adverse.toLowerCase()) ||
        adverse.toLowerCase().includes(h.diagnosisName.toLowerCase())
      )
      if (!inList) {
        conflicts.push({
          id: `CONF-${Date.now()}-3`,
          agent1Id: 'temporal',
          agent2Id: 'hypothesis',
          conflictType: 'temporal_adverse_effect',
          agent1Claim: `Temporal analysis suggests adverse effect or alternative: ${adverse}`,
          agent2Claim: `Hypothesis list does not include "${adverse}" among top candidates`,
          resolution: 'Pending agent debate — review medication timeline',
          resolvedByOrchestrator: false,
        })
      }
    }
  }

  return conflicts
}

export function applyUnresolvedConflictPenalty(conflicts: CaseConflict[]): number {
  const unresolved = conflicts.filter((c) => !c.resolvedByOrchestrator)
  return unresolved.length > 0 ? 0.1 : 0
}
