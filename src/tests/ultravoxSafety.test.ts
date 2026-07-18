import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockGetVoiceSessionById = vi.fn()
const mockUpdateVoiceSession = vi.fn()

vi.mock('../db/repository', () => ({
  repository: {
    getVoiceSessionById: (...args: unknown[]) => mockGetVoiceSessionById(...args),
    getVoiceSessionByIdSystem: (...args: unknown[]) => mockGetVoiceSessionById(...args),
    updateVoiceSession: (...args: unknown[]) => mockUpdateVoiceSession(...args),
  },
}))

vi.mock('./memoryService', () => ({
  finalizeVoiceSessionMemory: vi.fn(),
  loadMemoryContextForSession: vi.fn(async () => ''),
}))

import { processUltravoxTranscript } from '../services/voiceService'

describe('Ultravox transcript safety layer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetVoiceSessionById.mockResolvedValue({
      id: 'sess-1',
      persona: 'patient_intake',
      channel: 'web_session',
      transcript: [],
      metadata: {},
      status: 'in_progress',
      startedAt: new Date().toISOString(),
    })
  })

  it('escalates on critical transcript before any turn processing', async () => {
    const result = await processUltravoxTranscript('sess-1', 'severe chest pain radiating to arm', 'user')

    expect(result).toMatchObject({ escalated: true })
    expect(mockUpdateVoiceSession).toHaveBeenCalledWith(
      'sess-1',
      expect.objectContaining({ status: 'escalated' })
    )
  })

  it('does not escalate routine utterances', async () => {
    const result = await processUltravoxTranscript('sess-1', 'mild cough for two days', 'user')

    expect(result).not.toMatchObject({ escalated: true })
  })
})
