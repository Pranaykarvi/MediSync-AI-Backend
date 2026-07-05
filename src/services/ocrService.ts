import { logger } from '../lib/logger'

export async function processDocument(documentId: string): Promise<void> {
  logger.info('OCR processing stub invoked', { documentId })
}
