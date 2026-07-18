import { openai, isOpenAIConfigured, MODELS } from '../config/openai'
import { env } from '../config/env'
import { logger } from '../lib/logger'
import { withResilience } from '../lib/withResilience'

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return []

  if (!isOpenAIConfigured || !openai) {
    logger.warn('OpenAI not configured — using deterministic stub embeddings')
    return texts.map((t) => stubEmbedding(t))
  }
  const client = openai

  const response = await withResilience(
    () =>
      client.embeddings.create({
        model: MODELS.embedding,
        input: texts,
      }),
    { timeoutMs: 30_000, retries: 2, circuitKey: 'openai', fallback: null }
  )

  if (!response) {
    logger.warn('OpenAI embeddings unavailable — using deterministic stub embeddings')
    return texts.map((t) => stubEmbedding(t))
  }

  return response.data.map((row) => row.embedding)
}

export async function embedText(text: string): Promise<number[]> {
  const [vector] = await embedTexts([text])
  return vector ?? stubEmbedding(text)
}

function stubEmbedding(text: string): number[] {
  const dim = 1536
  const out = new Array<number>(dim).fill(0)
  for (let i = 0; i < text.length; i++) {
    out[i % dim] = (out[i % dim]! + text.charCodeAt(i)) % 1
  }
  return out
}

export function getEmbeddingModelName(): string {
  return env.OPENAI_EMBEDDING_MODEL
}
