import type { AudioChunk } from '../types'
import { callLLMJson } from '../../agents/helpers'

export interface VoiceProvider {
  transcribe(audio: AudioChunk, language: string): Promise<string>
  synthesize(text: string, language: string): Promise<AudioChunk>
}

/** OpenAI-backed provider; falls back to passthrough text when audio/STT unavailable. */
export class OpenAIVoiceProvider implements VoiceProvider {
  async transcribe(audio: AudioChunk, _language: string): Promise<string> {
    if (typeof audio.data === 'string') {
      return audio.data
    }
    // Audio buffer STT would use OpenAI Realtime/Whisper in production.
    return ''
  }

  async synthesize(text: string, _language: string): Promise<AudioChunk> {
    return { mimeType: 'text/plain', data: text }
  }
}

export async function generatePersonaTurn(
  systemPrompt: string,
  transcript: Array<{ speaker: string; text: string }>,
  userText: string
): Promise<{ reply: string; tools: Array<{ name: string; args: Record<string, unknown> }> }> {
  const llm = await callLLMJson(
    systemPrompt,
    JSON.stringify({
      conversation: transcript.slice(-12),
      latest_user_utterance: userText,
    })
  )

  return {
    reply: typeof llm?.reply === 'string' ? llm.reply : 'Could you tell me more?',
    tools: Array.isArray(llm?.tools)
      ? (llm.tools as Array<{ name: string; args: Record<string, unknown> }>)
      : [],
  }
}
