/**
 * Orchestrator unit tests.
 * Uses vi.mock to stub the repository and every agent, verifying that a partial
 * failure (one agent throws) still produces a complete pipeline run and that
 * the consensus computation is logged on each DiagnosisCandidate.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// ---------------------------------------------------------------------------
// Stub the environment so `import { env }` resolves without a real .env file.
// ---------------------------------------------------------------------------
vi.mock('../config/env', () => ({
  env: { OPENAI_MODEL: 'gpt-4o-mini-test', NODE_ENV: 'test', PIPELINE_TIMEOUT_MS: 60000 },
}))

// ---------------------------------------------------------------------------
// Stub the repository so runPipeline doesn't hit Supabase.
// ---------------------------------------------------------------------------
const mockGetCaseById = vi.fn()
const mockUpdateCase = vi.fn()
const mockListCases = vi.fn()
const mockGetPatientById = vi.fn()
const mockCreateAlert = vi.fn()
const mockSetPipelineJob = vi.fn()
const mockListCaseListItems = vi.fn()
const mockCreatePipelineRun = vi.fn()
const mockUpdatePipelineRun = vi.fn()
const mockGetRunningPipelineRunForCase = vi.fn()

vi.mock('../db/repository', () => ({
  repository: {
    getCaseById: (...args: unknown[]) => mockGetCaseById(...args),
    updateCase: (...args: unknown[]) => mockUpdateCase(...args),
    listCases: (...args: unknown[]) => mockListCases(...args),
    getPatientById: (...args: unknown[]) => mockGetPatientById(...args),
    createAlert: (...args: unknown[]) => mockCreateAlert(...args),
    setPipelineJob: (...args: unknown[]) => mockSetPipelineJob(...args),
    listCaseListItems: (...args: unknown[]) => mockListCaseListItems(...args),
    createPipelineRun: (...args: unknown[]) => mockCreatePipelineRun(...args),
    updatePipelineRun: (...args: unknown[]) => mockUpdatePipelineRun(...args),
    getRunningPipelineRunForCase: (...args: unknown[]) => mockGetRunningPipelineRunForCase(...args),
  },
}))

// ---------------------------------------------------------------------------
// Stub auditService.
// ---------------------------------------------------------------------------
vi.mock('../services/auditService', () => ({ log: vi.fn() }))

// ---------------------------------------------------------------------------
// Stub individual agents. We intentionally make the imaging agent throw so we
// can verify that the pipeline still completes with 7 successful outputs.
// ---------------------------------------------------------------------------
const makeResult = (agentId: string, confidence: number) => ({
  agentId,
  status: 'complete' as const,
  confidence,
  summary: `${agentId} done`,
  rawOutput: {
    hypotheses: [{ rank: 1, diagnosisName: 'Pneumonia', icdCode: 'J18.9', confidence: 72 }],
    compatibility_scores: { J18_9: 70 },
    consistency_score: 65,
    support_score: 60,
    prior_adjustment_score: 55,
    safety_score: 80,
  },
  sourcesUsed: [],
  durationMs: 10,
})

vi.mock('../agents/nlpAgent', () => ({ runNlpAgent: vi.fn(async () => makeResult('nlp', 75)) }))
vi.mock('../agents/hypothesisAgent', () => ({ runHypothesisAgent: vi.fn(async () => makeResult('hypothesis', 72)) }))
vi.mock('../agents/labAgent', () => ({ runLabAgent: vi.fn(async () => makeResult('lab', 68)) }))
vi.mock('../agents/temporalAgent', () => ({ runTemporalAgent: vi.fn(async () => makeResult('temporal', 65)) }))
vi.mock('../agents/epidemiologicalAgent', () => ({ runEpidemiologicalAgent: vi.fn(async () => makeResult('epidemiological', 55)) }))
vi.mock('../agents/drugAgent', () => ({ runDrugAgent: vi.fn(async () => makeResult('drug', 80)) }))
vi.mock('../agents/evidenceAgent', () => ({ runEvidenceAgent: vi.fn(async () => makeResult('evidence', 60)) }))
// imaging agent deliberately throws to simulate partial failure
vi.mock('../agents/imagingAgent', () => ({
  runImagingAgent: vi.fn(async () => { throw new Error('Imaging service unavailable') }),
}))

// ---------------------------------------------------------------------------
// The actual subject under test — imported AFTER all mocks are registered.
// ---------------------------------------------------------------------------
import { runPipeline } from '../agents/orchestrator'

// ---------------------------------------------------------------------------
// Test data helpers
// ---------------------------------------------------------------------------
const MOCK_CASE = {
  id: 'CASE-001',
  patientId: 'PAT-001',
  organizationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  chiefComplaint: 'Fever and cough',
  clinicalNotes: 'Patient presents with 3-day history of fever.',
  language: 'en-IN',
  pipelineStatus: 'idle',
  status: 'active',
  triageLevel: 'yellow',
  vitals: [],
  labResults: [],
  uploadedDocuments: [],
  agentOutputs: [],
  differential: [],
  interAgentAgreementScore: 0,
  conflicts: [],
  riskScores: { deterioration24h: 0, readmission30d: 0, icuEscalation: 0 },
  notes: [],
  collaborators: [],
  createdAt: '2026-07-08T00:00:00Z',
  updatedAt: '2026-07-08T00:00:00Z',
}

describe('runPipeline', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetCaseById.mockResolvedValue(MOCK_CASE)
    mockUpdateCase.mockResolvedValue(MOCK_CASE)
    mockListCases.mockResolvedValue([])
    mockGetPatientById.mockResolvedValue(null)
    mockCreateAlert.mockResolvedValue({})
    mockSetPipelineJob.mockResolvedValue(undefined)
    mockListCaseListItems.mockResolvedValue([])
    mockGetRunningPipelineRunForCase.mockResolvedValue(null)
    mockCreatePipelineRun.mockResolvedValue({
      id: 'RUN-001',
      caseId: 'CASE-001',
      orchestratorVersion: 'v2-debate',
      pipelineMode: 'macs_dx',
      status: 'running',
      startedAt: '2026-07-08T00:00:00Z',
    })
    mockUpdatePipelineRun.mockResolvedValue({})
  })

  it('completes even when imaging agent fails (partial failure tolerance)', async () => {
    await runPipeline('CASE-001')

    // Should have set pipelineStatus='complete', not 'error'
    const finalUpdate = mockUpdateCase.mock.calls.find(
      (call) => call[1]?.pipelineStatus === 'complete'
    )
    expect(finalUpdate).toBeDefined()
    expect(finalUpdate?.[1].pipelineStatus).toBe('complete')
  })

  it('produces differential with consensusComputation on each candidate', async () => {
    await runPipeline('CASE-001')

    const finalUpdate = mockUpdateCase.mock.calls.find(
      (call) => call[1]?.pipelineStatus === 'complete'
    )
    const differential = finalUpdate?.[1].differential as Array<{ consensusComputation?: unknown }>
    expect(Array.isArray(differential)).toBe(true)
    expect(differential.length).toBeGreaterThan(0)

    for (const candidate of differential) {
      expect(candidate.consensusComputation).toBeDefined()
      const cc = candidate.consensusComputation as {
        agentScores: Record<string, number>
        agentWeights: Record<string, number>
        weightedSum: number
        conflictPenalty: number
      }
      expect(cc.agentScores).toBeDefined()
      expect(cc.agentWeights).toBeDefined()
      expect(typeof cc.weightedSum).toBe('number')
      expect(typeof cc.conflictPenalty).toBe('number')
    }
  })

  it('stamps modelVersion on every AgentOutput', async () => {
    await runPipeline('CASE-001')

    const finalUpdate = mockUpdateCase.mock.calls.find(
      (call) => call[1]?.pipelineStatus === 'complete'
    )
    const agentOutputs = finalUpdate?.[1].agentOutputs as Array<{ modelVersion?: string; status: string }>
    expect(Array.isArray(agentOutputs)).toBe(true)

    for (const output of agentOutputs.filter((o) => o.status !== 'error')) {
      expect(output.modelVersion).toBe('gpt-4o-mini-test')
    }
  })

  it('records at least one alert after pipeline completion', async () => {
    await runPipeline('CASE-001')
    expect(mockCreateAlert).toHaveBeenCalled()
    // pipeline_complete alert should always fire
    const alertArgs = mockCreateAlert.mock.calls.map((c: Array<Record<string, unknown>>) => c[0])
    expect(alertArgs.some((a) => a.type === 'pipeline_complete')).toBe(true)
  })

  it('persists pipeline run with blackboard trace across execution', async () => {
    await runPipeline('CASE-001')

    expect(mockCreatePipelineRun).toHaveBeenCalledWith(
      expect.objectContaining({ orchestratorVersion: 'v2-debate', caseId: 'CASE-001' })
    )
    expect(mockUpdatePipelineRun).toHaveBeenCalledWith(
      'RUN-001',
      expect.objectContaining({ status: 'complete', blackboardTrace: expect.any(Object) })
    )
  })

  it('runs debate and attaches transcript when confidence gap exceeds 30', async () => {
    const { runHypothesisAgent } = await import('../agents/hypothesisAgent')
    const { runLabAgent } = await import('../agents/labAgent')
    vi.mocked(runHypothesisAgent).mockResolvedValueOnce({
      agentId: 'hypothesis',
      status: 'complete',
      confidence: 85,
      summary: 'hypothesis done',
      rawOutput: {
        hypotheses: [{ rank: 1, diagnosisName: 'Dengue', icdCode: 'A90', confidence: 85 }],
      },
      sourcesUsed: [],
      durationMs: 10,
    })
    vi.mocked(runLabAgent).mockResolvedValueOnce({
      agentId: 'lab',
      status: 'complete',
      confidence: 40,
      summary: 'lab done',
      rawOutput: { compatibility_scores: { dengue: 40 } },
      sourcesUsed: [],
      durationMs: 10,
    })

    await runPipeline('CASE-001')

    const finalUpdate = mockUpdateCase.mock.calls.find(
      (call) => call[1]?.pipelineStatus === 'complete'
    )
    const conflicts = finalUpdate?.[1].agentConflicts as Array<{
      debateTranscript?: unknown[]
    }>
    expect(Array.isArray(conflicts)).toBe(true)
    expect(conflicts.length).toBeGreaterThan(0)
    expect(conflicts[0]?.debateTranscript?.length).toBeGreaterThan(0)
  })

  it('resumes from an in-progress pipeline run after simulated restart', async () => {
    const priorNlp = {
      agentId: 'nlp' as const,
      status: 'complete' as const,
      confidence: 75,
      summary: 'nlp done',
      rawOutput: { symptoms: ['fever'] },
      sourcesUsed: [],
      durationMs: 10,
    }
    mockGetRunningPipelineRunForCase.mockResolvedValueOnce({
      id: 'RUN-RESUME',
      caseId: 'CASE-001',
      orchestratorVersion: 'v2-debate',
      pipelineMode: 'macs_dx',
      status: 'running',
      startedAt: '2026-07-08T00:00:00Z',
      blackboardTrace: {
        agent_context: [{ value: { caseId: 'CASE-001', chiefComplaint: 'Fever' }, writtenBy: 'orchestrator', at: '2026-07-08T00:00:00Z' }],
        'agent:nlp': [{ value: priorNlp, writtenBy: 'nlp', at: '2026-07-08T00:00:00Z' }],
      },
    })

    const { runNlpAgent } = await import('../agents/nlpAgent')
    await runPipeline('CASE-001')

    expect(mockCreatePipelineRun).not.toHaveBeenCalled()
    expect(vi.mocked(runNlpAgent)).not.toHaveBeenCalled()
    expect(mockUpdatePipelineRun).toHaveBeenCalledWith(
      'RUN-RESUME',
      expect.objectContaining({ status: 'complete' })
    )
  })
})
