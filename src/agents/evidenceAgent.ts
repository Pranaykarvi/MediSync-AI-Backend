import { searchPubMed } from '../lib/pubmed'
import type { AgentContext, AgentResult } from './types'
import { completeResult, errorResult } from './helpers'

export async function runEvidenceAgent(
  context: AgentContext,
  hypothesisResult?: AgentResult | null
): Promise<AgentResult> {
  const started = Date.now()
  try {
    const hypotheses =
      (hypothesisResult?.rawOutput?.hypotheses as Array<{ diagnosisName: string }> | undefined) ??
      [{ diagnosisName: context.chiefComplaint }]

    const evidenceByDiagnosis: Record<string, unknown[]> = {}
    const sourcesUsed: string[] = []

    for (const hyp of hypotheses.slice(0, 3)) {
      const query = `${hyp.diagnosisName} India diagnosis`
      const papers = await searchPubMed(query, 3)
      evidenceByDiagnosis[hyp.diagnosisName] = papers.map((p) => ({
        source: p.title,
        sourceType: 'literature',
        qualityLevel: p.year >= 2020 ? 'high' : 'medium',
        excerpt: p.abstract.slice(0, 200),
        url: p.url,
        publishedYear: p.year,
      }))
      if (papers.length > 0) sourcesUsed.push('pubmed')
    }

    const totalEvidence = Object.values(evidenceByDiagnosis).flat().length
    const supportScore = totalEvidence > 0 ? Math.min(90, 60 + totalEvidence * 8) : 40

    return completeResult(
      'evidence',
      supportScore,
      `Retrieved ${totalEvidence} evidence item(s) for top hypotheses`,
      { evidence_by_diagnosis: evidenceByDiagnosis, support_score: supportScore },
      sourcesUsed.length > 0 ? sourcesUsed : ['fallback_literature'],
      Date.now() - started
    )
  } catch (error) {
    return errorResult(
      'evidence',
      error instanceof Error ? error.message : 'Evidence agent failed',
      Date.now() - started
    )
  }
}
