import { Pinecone, type Index } from '@pinecone-database/pinecone'
import { env } from './env'

export const isPineconeConfigured = Boolean(env.PINECONE_API_KEY)

let pineconeClient: Pinecone | null = null

if (isPineconeConfigured) {
  pineconeClient = new Pinecone({ apiKey: env.PINECONE_API_KEY! })
}

export function getPineconeClient(): Pinecone | null {
  return pineconeClient
}

export function getPineconeIndex(): Index | null {
  if (!pineconeClient) {
    return null
  }
  return pineconeClient.index(env.PINECONE_INDEX_NAME)
}
