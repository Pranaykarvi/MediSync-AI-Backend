/**
 * caseService unit tests.
 * Covers: pipeline idempotency (409 when already running), override reason persistence.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../config/env', () => ({
  env: { OPENAI_MODEL: 'gpt-4o-mini-test', NODE_ENV: 'test', ORG_ID: 'org-test' },
}))

const mockGetCaseById = vi.fn()
const mockUpdateCase = vi.fn()
const mockSetPipelineJob = vi.fn()
const mockListCases = vi.fn()
const mockGetPatientById = vi.fn()
const ORG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

vi.mock('../db/repository', () => ({
  repository: {
    getCaseById: (...args: unknown[]) => mockGetCaseById(...args),
    updateCase: (...args: unknown[]) => mockUpdateCase(...args),
    setPipelineJob: (...args: unknown[]) => mockSetPipelineJob(...args),
    listCases: (...args: unknown[]) => mockListCases(...args),
    getPatientById: (...args: unknown[]) => mockGetPatientById(...args),
  },
}))

vi.mock('../services/auditService', () => ({ log: vi.fn() }))
vi.mock('../agents/orchestrator', () => ({ runPipeline: vi.fn() }))

import { triggerPipeline, updateDiagnosisDecision } from '../services/caseService'

const baseCase = (pipelineStatus = 'idle') => ({
  id: 'CASE-002',
  patientId: 'PAT-002',
  pipelineStatus,
  status: 'active',
  triageLevel: 'yellow',
  chiefComplaint: 'Headache',
  clinicalNotes: '',
  language: 'en-IN',
  department: 'General Medicine',
  assignedDoctorId: 'DOC-001',
  assignedDoctorName: 'Dr Test',
  differential: [
    {
      id: 'DIAG-001',
      rank: 1,
      diagnosisName: 'Migraine',
      icdCode: 'G43.9',
      confidence: 0.72,
      doctorDecision: 'pending',
      agentAgreementScore: 0.8,
      supportingEvidence: [],
      contradictingFactors: [],
      drugWarnings: [],
      recommendedTests: [],
    },
  ],
  agentOutputs: [],
  interAgentAgreementScore: 0.8,
  conflicts: [],
  riskScores: { deterioration24h: 20, readmission30d: 15, icuEscalation: 10 },
  vitals: [],
  labResults: [],
  uploadedDocuments: [],
  notes: [],
  collaborators: [],
  createdAt: '2026-07-08T00:00:00Z',
  updatedAt: '2026-07-08T00:00:00Z',
})

describe('triggerPipeline — idempotency', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSetPipelineJob.mockResolvedValue(undefined)
  })

  it('returns 409 AppError when pipeline is already running', async () => {
    mockGetCaseById.mockResolvedValue(baseCase('running'))

    await expect(triggerPipeline('CASE-002', 'DOC-001', ORG)).rejects.toMatchObject({
      statusCode: 409,
    })
    // updateCase must NOT be called — we didn't start a second run
    expect(mockUpdateCase).not.toHaveBeenCalled()
  })

  it('sets pipelineStatus=running and fires void pipeline when idle', async () => {
    mockGetCaseById.mockResolvedValue(baseCase('idle'))
    mockUpdateCase.mockResolvedValue(baseCase('running'))

    const result = await triggerPipeline('CASE-002', 'DOC-001', ORG)
    expect(result.jobId).toMatch(/^job-CASE-002-/)
    expect(mockUpdateCase).toHaveBeenCalledWith(
      'CASE-002',
      expect.objectContaining({ pipelineStatus: 'running' }),
      ORG
    )
  })
})

describe('updateDiagnosisDecision — override reason persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetCaseById.mockResolvedValue(baseCase())
    mockUpdateCase.mockImplementation((_id: string, updates: Record<string, unknown>) =>
      Promise.resolve({ ...baseCase(), ...updates })
    )
  })

  it('persists overrideReasonCode and overrideReasonNote on the matching candidate', async () => {
    const updated = await updateDiagnosisDecision(
      'CASE-002',
      'DIAG-001',
      'rejected',
      'DOC-001',
      'Disagrees with imaging',
      undefined,
      'imaging_conflict',
      'Chest X-ray shows clear lung fields, not consistent with pneumonia',
      ORG
    )

    const dx = updated.find((d: { id: string }) => d.id === 'DIAG-001')
    expect(dx?.doctorDecision).toBe('rejected')
    expect(dx?.overrideReasonCode).toBe('imaging_conflict')
    expect(dx?.overrideReasonNote).toBe('Chest X-ray shows clear lung fields, not consistent with pneumonia')
  })

  it('does not mutate other candidates when patching one', async () => {
    const updated = await updateDiagnosisDecision(
      'CASE-002',
      'DIAG-001',
      'accepted',
      'DOC-001',
      undefined,
      undefined,
      undefined,
      undefined,
      ORG
    )
    expect(updated).toHaveLength(1)
    expect(updated[0].id).toBe('DIAG-001')
  })
})
