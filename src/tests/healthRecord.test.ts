import { describe, it, expect, vi, beforeEach } from 'vitest'

const ORG = '00000000-0000-0000-0000-000000000001'
const PATIENT_ID = '10000000-0000-0000-0000-000000000001'
const SESSION_ID = '40000000-0000-0000-0000-000000000001'
const EVENT_ID = '50000000-0000-0000-0000-000000000001'

const repoMock = vi.hoisted(() => ({
  createHealthRecordEvent: vi.fn(),
  markHealthRecordEventIndexed: vi.fn().mockResolvedValue(undefined),
  listHealthRecordEvents: vi.fn().mockResolvedValue([]),
  upsertReceptionQueueBySession: vi.fn().mockResolvedValue({}),
  updateReceptionQueueBySession: vi.fn().mockResolvedValue({}),
  getVoiceSessionByIdSystem: vi.fn(),
  updateVoiceSession: vi.fn().mockResolvedValue({}),
  listOrganizationMembers: vi.fn().mockResolvedValue([]),
}))
const embedAndUpsertMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const openaiCreateMock = vi.hoisted(() => vi.fn())

vi.mock('../db/repository', () => ({ repository: repoMock }))
vi.mock('../services/vaultService', () => ({ embedAndUpsert: embedAndUpsertMock }))
vi.mock('../config/openai', () => ({
  openai: { chat: { completions: { create: openaiCreateMock } } },
  isOpenAIConfigured: true,
  MODELS: { chat: 'gpt-4o-mini-test', embedding: 'test-embed' },
}))

import * as healthRecordService from '../services/healthRecordService'
import * as intakeProcessingService from '../services/intakeProcessingService'
import { updateReceptionQueueHandler } from '../voice/handlers/updateReceptionQueue'
import { isToolAllowedForPersona } from '../voice/tools'
import type { SessionContext } from '../voice/types'

const intakeCtx: SessionContext = {
  sessionId: SESSION_ID,
  organizationId: ORG,
  patientId: PATIENT_ID,
  language: 'en-IN',
  channel: 'web_session',
}

const llmJson = (obj: unknown) => ({
  choices: [{ message: { content: JSON.stringify(obj) } }],
})

beforeEach(() => {
  vi.clearAllMocks()
  repoMock.createHealthRecordEvent.mockResolvedValue({ id: EVENT_ID })
  repoMock.listHealthRecordEvents.mockResolvedValue([])
  repoMock.markHealthRecordEventIndexed.mockResolvedValue(undefined)
})

describe('healthRecordService.createEvent', () => {
  it('writes the event, indexes it in the vault, and marks it indexed', async () => {
    const eventId = await healthRecordService.createEvent({
      patientId: PATIENT_ID,
      organizationId: ORG,
      eventType: 'case_opened',
      summary: 'New case opened: fever',
      clinicalData: { chiefComplaint: 'fever' },
      recordedBy: 'doc-1',
    })

    expect(eventId).toBe(EVENT_ID)
    expect(repoMock.createHealthRecordEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'case_opened', organizationId: ORG })
    )
    expect(embedAndUpsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: `health-event-${EVENT_ID}`,
        metadata: expect.objectContaining({
          contentType: 'health_record_event',
          patientId: PATIENT_ID,
        }),
      })
    )
    expect(repoMock.markHealthRecordEventIndexed).toHaveBeenCalledWith(EVENT_ID)
  })

  it('throws TENANT_ISOLATION_VIOLATION without an organization', async () => {
    await expect(
      healthRecordService.createEvent({
        patientId: PATIENT_ID,
        organizationId: '',
        eventType: 'case_opened',
        summary: 'x',
      })
    ).rejects.toThrow(/TENANT_ISOLATION_VIOLATION/)
  })

  it('still returns the event id when vault indexing fails', async () => {
    embedAndUpsertMock.mockRejectedValueOnce(new Error('pinecone down'))
    const eventId = await healthRecordService.createEvent({
      patientId: PATIENT_ID,
      organizationId: ORG,
      eventType: 'alert_triggered',
      summary: 'Critical alert',
    })
    expect(eventId).toBe(EVENT_ID)
    expect(repoMock.markHealthRecordEventIndexed).not.toHaveBeenCalled()
  })
})

describe('healthRecordService.getPatientHealthSummary', () => {
  it('aggregates diagnoses, prescriptions, symptoms, vitals, and alerts', async () => {
    repoMock.listHealthRecordEvents.mockResolvedValue([
      {
        eventType: 'vitals_recorded',
        summary: 'Vitals',
        clinicalData: { bpSystolic: 120, spo2: 97 },
        recordedAt: '2026-07-18T10:00:00Z',
      },
      {
        eventType: 'diagnosis_accepted',
        summary: 'Dx',
        clinicalData: { diagnosisName: 'Dengue fever', icdCode: '1D20' },
        recordedAt: '2026-07-17T10:00:00Z',
      },
      {
        eventType: 'prescription_issued',
        summary: 'Rx',
        clinicalData: { drugs: [{ genericName: 'Paracetamol' }] },
        recordedAt: '2026-07-17T11:00:00Z',
      },
      {
        eventType: 'intake_call',
        summary: 'Intake',
        clinicalData: { symptoms: ['fever', 'headache'] },
        recordedAt: '2026-07-16T10:00:00Z',
      },
      {
        eventType: 'alert_triggered',
        summary: 'Alert',
        clinicalData: {},
        recordedAt: '2026-07-16T09:00:00Z',
      },
    ])

    const summary = await healthRecordService.getPatientHealthSummary(PATIENT_ID, ORG)
    expect(summary.totalInteractions).toBe(5)
    expect(summary.diagnosisHistory[0]).toMatchObject({ name: 'Dengue fever', icdCode: '1D20' })
    expect(summary.prescriptionHistory[0]!.drugs).toEqual(['Paracetamol'])
    expect(summary.recentSymptoms).toEqual(['fever', 'headache'])
    expect(summary.recentVitals).toMatchObject({ bpSystolic: 120 })
    expect(summary.alertCount).toBe(1)
  })

  it('returns the empty summary for a patient with no events', async () => {
    const summary = await healthRecordService.getPatientHealthSummary(PATIENT_ID, ORG)
    expect(summary.totalInteractions).toBe(0)
    expect(summary.lastInteraction).toBeNull()
  })
})

describe('updateReceptionQueue voice tool', () => {
  it('upserts the queue row keyed by voice session', async () => {
    const result = await updateReceptionQueueHandler(
      {
        patientName: 'Asha Devi',
        chiefComplaint: 'fever for three days',
        symptoms: ['fever', 'headache'],
        urgencyLevel: 'urgent',
        urgencyReason: 'high fever with vomiting',
      },
      intakeCtx
    )
    expect(result).toBe('updated')
    expect(repoMock.upsertReceptionQueueBySession).toHaveBeenCalledWith(
      expect.objectContaining({
        voiceSessionId: SESSION_ID,
        organizationId: ORG,
        patientName: 'Asha Devi',
        urgencyLevel: 'urgent',
        status: 'active',
      })
    )
  })

  it('never surfaces queue failures to the patient', async () => {
    repoMock.upsertReceptionQueueBySession.mockRejectedValueOnce(new Error('db down'))
    const result = await updateReceptionQueueHandler({ patientName: 'X' }, intakeCtx)
    expect(result).toBe('updated')
  })

  it('RBAC: only patient_intake can call updateReceptionQueue', () => {
    expect(isToolAllowedForPersona('patient_intake', 'updateReceptionQueue')).toBe(true)
    for (const persona of ['doctor_dictation', 'appointment_taker', 'doctor_line'] as const) {
      expect(isToolAllowedForPersona(persona, 'updateReceptionQueue')).toBe(false)
    }
  })
})

describe('intakeProcessingService.processCompletedIntakeCall', () => {
  const transcript = [
    { speaker: 'assistant', text: 'Namaste, I am Aarogya. What has been bothering you?', at: 't1' },
    { speaker: 'user', text: 'I have had a high fever and headache for three days now.', at: 't2' },
    { speaker: 'user', text: 'I am taking paracetamol but it is not helping much.', at: 't3' },
  ]

  it('extracts data, summarizes, writes the health record event, and closes the queue', async () => {
    repoMock.getVoiceSessionByIdSystem.mockResolvedValue({
      id: SESSION_ID,
      persona: 'patient_intake',
      organizationId: ORG,
      patientId: PATIENT_ID,
      transcript,
    })
    openaiCreateMock
      .mockResolvedValueOnce(
        llmJson({
          chiefComplaint: 'fever for three days',
          symptoms: ['fever', 'headache'],
          currentMedications: ['paracetamol'],
        })
      )
      .mockResolvedValueOnce({
        choices: [{ message: { content: 'Patient reports 3 days of fever and headache.' } }],
      })

    await intakeProcessingService.processCompletedIntakeCall(SESSION_ID)

    expect(repoMock.updateVoiceSession).toHaveBeenCalledWith(
      SESSION_ID,
      expect.objectContaining({
        conversationSummary: 'Patient reports 3 days of fever and headache.',
        extractedClinicalData: expect.objectContaining({ chiefComplaint: 'fever for three days' }),
      })
    )
    expect(repoMock.createHealthRecordEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'intake_call', recordedBy: 'aarogya' })
    )
    expect(repoMock.updateReceptionQueueBySession).toHaveBeenCalledWith(
      SESSION_ID,
      expect.objectContaining({
        status: 'completed',
        chiefComplaint: 'fever for three days',
        extractedSymptoms: ['fever', 'headache'],
        extractedMedications: ['paracetamol'],
      })
    )
  })

  it('skips non-intake personas', async () => {
    repoMock.getVoiceSessionByIdSystem.mockResolvedValue({
      id: SESSION_ID,
      persona: 'doctor_line',
      transcript,
    })
    await intakeProcessingService.processCompletedIntakeCall(SESSION_ID)
    expect(repoMock.createHealthRecordEvent).not.toHaveBeenCalled()
  })

  it('closes the queue without an event when the transcript is trivial', async () => {
    repoMock.getVoiceSessionByIdSystem.mockResolvedValue({
      id: SESSION_ID,
      persona: 'patient_intake',
      organizationId: ORG,
      patientId: PATIENT_ID,
      transcript: [{ speaker: 'user', text: 'hi', at: 't1' }],
    })
    await intakeProcessingService.processCompletedIntakeCall(SESSION_ID)
    expect(repoMock.createHealthRecordEvent).not.toHaveBeenCalled()
    expect(repoMock.updateReceptionQueueBySession).toHaveBeenCalledWith(
      SESSION_ID,
      expect.objectContaining({ status: 'completed' })
    )
  })

  it('extractClinicalData returns empty object on LLM failure', async () => {
    openaiCreateMock.mockRejectedValue(new Error('rate limit'))
    const data = await intakeProcessingService.extractClinicalData('user: fever for a week now')
    expect(data).toEqual({})
  })
})

describe('intakeProcessingService.suggestDoctors', () => {
  const members = [
    { clerkUserId: 'doc-1', name: 'Dr. Mehta', specialization: 'Rheumatology', role: 'doctor', status: 'active' },
    { clerkUserId: 'doc-2', name: 'Dr. Patel', specialization: 'General Medicine', role: 'doctor', status: 'active' },
    { clerkUserId: 'fd-1', name: 'Front Desk', role: 'front_desk', status: 'active' },
  ]

  it('ranks doctors via the LLM and returns the top matches', async () => {
    repoMock.listOrganizationMembers.mockResolvedValue(members)
    openaiCreateMock.mockResolvedValueOnce(
      llmJson({
        rankings: [
          { doctorId: 'doc-2', score: 90, matchReason: 'General medicine fits fever workup' },
          { doctorId: 'doc-1', score: 40, matchReason: 'Specialty less relevant' },
        ],
      })
    )
    const suggested = await intakeProcessingService.suggestDoctors(ORG, {
      chiefComplaint: 'fever',
      symptoms: ['fever'],
    })
    expect(suggested[0]).toMatchObject({ doctorId: 'doc-2', doctorName: 'Dr. Patel', score: 90 })
    expect(suggested).toHaveLength(2)
  })

  it('falls back to unranked doctors when the LLM fails', async () => {
    repoMock.listOrganizationMembers.mockResolvedValue(members)
    openaiCreateMock.mockRejectedValue(new Error('down'))
    const suggested = await intakeProcessingService.suggestDoctors(ORG, { symptoms: ['fever'] })
    expect(suggested).toHaveLength(2)
    expect(suggested[0]!.matchReason).toBe('Available for consultation')
  })
})
