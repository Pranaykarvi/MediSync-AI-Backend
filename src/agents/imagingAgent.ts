import type { AgentContext, AgentResult } from './types'
import { callLLMJson, completeResult, errorResult } from './helpers'

export async function runImagingAgent(
  context: AgentContext,
  _hypothesisResult?: AgentResult | null
): Promise<AgentResult> {
  const started = Date.now()
  try {
    if (context.uploadedDocumentIds.length === 0) {
      return completeResult(
        'imaging',
        0,
        'No imaging or documents available for this case',
        { findings: [], compatibility: 0 },
        [],
        Date.now() - started
      )
    }

    const llm = await callLLMJson(
      'You are a clinical imaging assistant. Describe clinical findings from available document metadata. Output JSON with findings array and compatibility score.',
      JSON.stringify({
        document_ids: context.uploadedDocumentIds,
        complaint: context.chiefComplaint,
      })
    )

    const findings =
      (llm?.findings as unknown[] | undefined) ??
      context.uploadedDocumentIds.map((id) => ({
        documentId: id,
        finding: 'Document available for clinician review; automated analysis pending full OCR',
      }))
    const compatibility = Number(llm?.compatibility ?? 55)

    return completeResult(
      'imaging',
      compatibility,
      `Analyzed ${context.uploadedDocumentIds.length} uploaded document(s)`,
      { findings, compatibility },
      ['uploaded_documents'],
      Date.now() - started
    )
  } catch (error) {
    return errorResult(
      'imaging',
      error instanceof Error ? error.message : 'Imaging agent failed',
      Date.now() - started
    )
  }
}
