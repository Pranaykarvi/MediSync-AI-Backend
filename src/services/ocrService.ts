import { logger } from '../lib/logger'

export interface OcrResult {
  text: string
  status: 'complete' | 'failed' | 'skipped'
  engine?: string
}

function isPdf(fileName: string, mimeType?: string): boolean {
  return (
    mimeType === 'application/pdf' ||
    fileName.toLowerCase().endsWith('.pdf')
  )
}

function isImage(fileName: string, mimeType?: string): boolean {
  if (mimeType?.startsWith('image/')) return true
  return /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i.test(fileName)
}

function isPlainText(fileName: string, mimeType?: string): boolean {
  if (mimeType === 'text/plain' || mimeType === 'text/markdown') return true
  return /\.(txt|md|csv|json)$/i.test(fileName)
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  // pdf-parse's default export can break under some ESM loaders — use CJS entry.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pdfParse = require('pdf-parse') as (buf: Buffer) => Promise<{ text?: string }>
  const result = await pdfParse(buffer)
  return (result.text ?? '').trim()
}

async function extractImageText(buffer: Buffer): Promise<string> {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  try {
    const {
      data: { text },
    } = await worker.recognize(buffer)
    return (text ?? '').trim()
  } finally {
    await worker.terminate()
  }
}

/**
 * Parse / OCR a document buffer into searchable text for vault embedding.
 */
export async function extractDocumentText(params: {
  buffer: Buffer
  fileName: string
  mimeType?: string
}): Promise<OcrResult> {
  const { buffer, fileName, mimeType } = params

  try {
    if (isPlainText(fileName, mimeType)) {
      const text = buffer.toString('utf8').trim()
      return {
        text,
        status: text ? 'complete' : 'failed',
        engine: 'utf8',
      }
    }

    if (isPdf(fileName, mimeType)) {
      const text = await extractPdfText(buffer)
      // Scanned PDFs may have little/no text layer — still mark complete if any text.
      return {
        text,
        status: text ? 'complete' : 'failed',
        engine: 'pdf-parse',
      }
    }

    if (isImage(fileName, mimeType)) {
      const text = await extractImageText(buffer)
      return {
        text,
        status: text ? 'complete' : 'failed',
        engine: 'tesseract',
      }
    }

    // Last resort: try UTF-8 decode for unknown text-like uploads
    const asText = buffer.toString('utf8').trim()
    if (asText && !asText.includes('\u0000')) {
      return { text: asText, status: 'complete', engine: 'utf8-fallback' }
    }

    return { text: '', status: 'skipped', engine: 'none' }
  } catch (err) {
    logger.warn('Document text extraction failed', {
      fileName,
      error: err instanceof Error ? err.message : String(err),
    })
    return { text: '', status: 'failed' }
  }
}

/** @deprecated Prefer extractDocumentText — kept for callers that only pass an id */
export async function processDocument(documentId: string): Promise<void> {
  logger.info('OCR processDocument stub — use extractDocumentText with file buffer', {
    documentId,
  })
}
