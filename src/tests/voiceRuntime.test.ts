import { describe, it, expect, vi } from 'vitest'

vi.mock('../db/repository', () => ({
  repository: {},
}))

import { voiceAgentRuntime } from '../voice/runtime'

describe('VoiceAgentRuntime', () => {
  it('exposes a single shared runtime for all personas', () => {
    expect(voiceAgentRuntime).toBeDefined()
    expect(typeof voiceAgentRuntime.onTranscriptChunk).toBe('function')
    expect(typeof voiceAgentRuntime.checkSafetyInterrupt).toBe('function')
    expect(typeof voiceAgentRuntime.startSession).toBe('function')
  })
})
