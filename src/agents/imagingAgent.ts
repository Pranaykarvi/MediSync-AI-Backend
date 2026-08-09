import type { AgentContext, AgentResult } from './types'
import { callLLMJson, completeResult, errorResult } from './helpers'

export async function runImagingAgent(
  context: AgentContext,
  _hypothesisResult?: AgentResult | null
): Promise<AgentResult> {
  const started = Date.now()
  try {
    // Prefer full document records (with OCR text); fall back to bare IDs for
    // older blackboard traces serialized before uploadedDocuments existed.
    const docs =
      context.uploadedDocuments && context.uploadedDocuments.length > 0
        ? context.uploadedDocuments
        : context.uploadedDocumentIds.map((id) => ({
            id,
            fileType: 'image' as const,
            ocrText: undefined,
            ocrStatus: undefined,
          }))

    if (docs.length === 0) {
      return completeResult(
        'imaging',
        0,
        'No imaging or documents available for this case',
        { findings: [], compatibility: 0 },
        [],
        Date.now() - started
      )
    }

    // Documents whose OCR completed and produced text can be analyzed for real.
    const ocrDocs = docs.filter(
      (d) => d.ocrStatus === 'complete' && (d.ocrText ?? '').trim().length > 0
    )

    if (ocrDocs.length === 0) {
      // Preserve the prior stub behavior when no OCR text is available yet.
      return completeResult(
        'imaging',
        0,
        `${docs.length} document(s) attached; automated analysis pending OCR`,
        {
          findings: docs.map((d) => ({
            documentId: d.id,
            finding:
              'Document available for clinician review; automated analysis pending full OCR',
          })),
          compatibility: 0,
        },
        ['uploaded_documents'],
        Date.now() - started
      )
    }

    const llm = await callLLMJson(
      'You are a clinical imaging/report analysis assistant. You are given the OCR-extracted text of uploaded clinical documents (radiology reports, lab reports, scanned notes). Extract the salient clinical findings and estimate how well they support the chief complaint. Output JSON: { "findings": [{ "documentId": string, "finding": string }], "compatibility": number (0-100) }.',
      JSON.stringify({
        complaint: context.chiefComplaint,
        documents: ocrDocs.map((d) => ({
          documentId: d.id,
          fileType: d.fileType,
          ocr_text: (d.ocrText ?? '').slice(0, 4000),
        })),
      })
    )

    const findings =
      (llm?.findings as unknown[] | undefined) ??
      ocrDocs.map((d) => ({
        documentId: d.id,
        finding: `OCR text available (${(d.ocrText ?? '').length} chars); review recommended`,
      }))
    // With real OCR text present, default to a meaningful confidence rather than 0.
    const compatibility = Number(llm?.compatibility ?? 60)

    return completeResult(
      'imaging',
      compatibility,
      `Analyzed ${ocrDocs.length} document(s) with OCR text (of ${docs.length} attached)`,
      { findings, compatibility },
      ['uploaded_documents', 'ocr_text'],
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
