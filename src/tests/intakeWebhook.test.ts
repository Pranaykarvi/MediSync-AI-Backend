import { describe, it, expect, vi, beforeEach } from 'vitest'

const ORG = '00000000-0000-0000-0000-000000000001'
const SESSION_ID = '40000000-0000-0000-0000-000000000002'
const CALL_ID = 'uv-call-123'

const repoMock = vi.hoisted(() => ({
  getVoiceSessionByUltravoxCallId: vi.fn(),
  getVoiceSessionByIdSystem: vi.fn(),
  updateVoiceSession: vi.fn().mockResolvedValue({}),
  updateReceptionQueueBySession: vi.fn().mockResolvedValue({}),
  writeAudit: vi.fn().mockResolvedValue({}),
}))
const processIntakeMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const createEventMock = vi.hoisted(() => vi.fn().mockResolvedValue('evt-1'))
const finalizeMemoryMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))

vi.mock('../db/repository', () => ({ repository: repoMock }))
vi.mock('../services/intakeProcessingService', () => ({
  processCompletedIntakeCall: processIntakeMock,
}))
vi.mock('../services/healthRecordService', () => ({ createEvent: createEventMock }))
vi.mock('../services/memoryService', () => ({
  finalizeVoiceSessionMemory: finalizeMemoryMock,
  loadMemoryContextForSession: vi.fn().mockResolvedValue(''),
}))

import { handleUltravoxCallEvent } from '../services/voiceService'

const flushAsync = () => new Promise((r) => setTimeout(r, 10))

const baseSession = (persona: string, overrides: Record<string, unknown> = {}) => ({
  id: SESSION_ID,
  persona,
  channel: 'web_session',
  organizationId: ORG,
  patientId: '10000000-0000-0000-0000-000000000001',
  transcript: [],
  metadata: { ultravoxCallId: CALL_ID },
  status: 'in_progress',
  startedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('Ultravox webhook → post-call processing', () => {
  it('call.ended on a patient_intake session fires the intake processor', async () => {
    repoMock.getVoiceSessionByUltravoxCallId.mockResolvedValue(baseSession('patient_intake'))

    const result = await handleUltravoxCallEvent(CALL_ID, 'call.ended')
    await flushAsync()

    expect(result.status).toBe('completed')
    expect(processIntakeMock).toHaveBeenCalledWith(SESSION_ID)
    expect(createEventMock).not.toHaveBeenCalled()
  })

  it('call.ended on a doctor_line session writes a doctor_call health record event', async () => {
    repoMock.getVoiceSessionByUltravoxCallId.mockResolvedValue(baseSession('doctor_line'))

    const result = await handleUltravoxCallEvent(CALL_ID, 'call.ended')
    await flushAsync()

    expect(result.status).toBe('completed')
    expect(createEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'doctor_call',
        organizationId: ORG,
        voiceSessionId: SESSION_ID,
      })
    )
    expect(processIntakeMock).not.toHaveBeenCalled()
  })

  it('call.failed on a patient_intake session marks the queue row abandoned', async () => {
    repoMock.getVoiceSessionByUltravoxCallId.mockResolvedValue(baseSession('patient_intake'))

    const result = await handleUltravoxCallEvent(CALL_ID, 'call.failed', 'network drop')
    await flushAsync()

    expect(result.status).toBe('abandoned')
    expect(repoMock.updateReceptionQueueBySession).toHaveBeenCalledWith(
      SESSION_ID,
      expect.objectContaining({ status: 'abandoned' })
    )
    expect(processIntakeMock).not.toHaveBeenCalled()
  })

  it('ignores unknown call IDs', async () => {
    repoMock.getVoiceSessionByUltravoxCallId.mockResolvedValue(null)
    const result = await handleUltravoxCallEvent('nope', 'call.ended')
    expect(result.status).toBe('unknown_call')
  })
})
