import OpenAI from 'openai'
import { env } from './env'

export const isOpenAIConfigured = Boolean(env.OPENAI_API_KEY)

export const openai = isOpenAIConfigured
  ? new OpenAI({ apiKey: env.OPENAI_API_KEY })
  : null

export const MODELS = {
  chat: env.OPENAI_MODEL,
  embedding: env.OPENAI_EMBEDDING_MODEL,
} as const
