import { logger } from '../lib/logger'

export interface OcrResult {
  text: string
  status: 'complete' | 'failed' | 'skipped'
  engine?: string
}

function isPdf(fileName: string, mimeType?: string): boolean {
  return mimeType === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf')
}

function isImage(fileName: string, mimeType?: string): boolean {
  if (mimeType?.startsWith('image/')) return true
  return /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i.test(fileName)
}

function isPlainText(fileName: string, mimeType?: string): boolean {
  if (mimeType === 'text/plain' || mimeType === 'text/markdown') return true
  return /\.(txt|md|csv|json)$/i.test(fileName)
}

function loadPdfParse(): (buf: Buffer) => Promise<{ text?: string }> {
  // Use the library entry (not the package root). The root entry runs a
  // debug harness when `module.parent` is unset under some loaders (tsx).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('pdf-parse/lib/pdf-parse.js') as (buf: Buffer) => Promise<{ text?: string }>
}

/** Best-effort extract for simple text-drawing PDFs when pdf-parse fails. */
function extractPdfTextFallback(buffer: Buffer): string {
  const raw = buffer.toString('latin1')
  const parts: string[] = []
  const re = /\((?:\\.|[^\\)])*\)\s*Tj/g
  let match: RegExpExecArray | null
  while ((match = re.exec(raw)) !== null) {
    const inner = match[0].slice(1, match[0].lastIndexOf(')'))
    const decoded = inner
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\')
    if (decoded.trim()) parts.push(decoded)
  }
  return parts.join('\n').trim()
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  try {
    const pdfParse = loadPdfParse()
    const result = await pdfParse(buffer)
    const text = (result.text ?? '').trim()
    if (text) return text
  } catch (err) {
    logger.warn('pdf-parse failed — trying content-stream fallback', {
      error: err instanceof Error ? err.message : String(err),
    })
  }
  return extractPdfTextFallback(buffer)
}

const OCR_RETRY_DELAY_MS = 5000

/**
 * Run an async extraction, retrying once after a delay if it THROWS (transient
 * failure — e.g. tesseract worker crash). Deterministic empty results are not
 * retried. Task C.5.
 */
async function withOcrRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    logger.warn(`OCR ${label} failed, retrying in ${OCR_RETRY_DELAY_MS}ms`, {
      error: err instanceof Error ? err.message : String(err),
    })
    await new Promise((resolve) => setTimeout(resolve, OCR_RETRY_DELAY_MS))
    return fn()
  }
}

async function extractImageText(buffer: Buffer): Promise<string> {
  return withOcrRetry('image/tesseract', async () => {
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
  })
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

/** @deprecated Prefer extractDocumentText */
export async function processDocument(documentId: string): Promise<void> {
  logger.info('OCR processDocument stub — use extractDocumentText with file buffer', {
    documentId,
  })
}
