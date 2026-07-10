import type { VoicePersonaConfig, SessionContext } from '../types'

export interface VoiceCallSession {
  callId: string
  joinUrl?: string
  provider: 'ultravox' | 'openai' | 'browser'
}

export interface VoiceCallProvider {
  createCall(persona: VoicePersonaConfig, ctx: SessionContext): Promise<VoiceCallSession>
}
