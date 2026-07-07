/**
 * Agent fallback / error-path tests.
 * Verifies that each agent wraps errors and returns a structured result
 * rather than propagating an uncaught exception.
 *
 * We mock the OpenAI client at the module level; each test configures the
 * mock to throw so we can exercise the error branch without network I/O.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../config/env', () => ({
  env: {
    OPENAI_MODEL: 'gpt-4o-mini-test',
    OPENAI_API_KEY: 'sk-test',
    PINECONE_API_KEY: undefined,
    PUBMED_BASE_URL: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils',
    PUBMED_API_KEY: undefined,
    IDSP_API_URL: 'https://idsp.nic.in/api',
    IDSP_API_KEY: undefined,
    NODE_ENV: 'test',
  },
}))

// Stub the OpenAI SDK so no real HTTP calls are made.
const mockCreate = vi.fn()
vi.mock('openai', () => {
  return {
    default: vi.fn().mockImplementation(() => ({
      chat: { completions: { create: mockCreate } },
    })),
  }
})

// Stub Pinecone (used by evidenceAgent).
vi.mock('@pinecone-database/pinecone', () => ({
  Pinecone: vi.fn().mockImplementation(() => ({
    index: vi.fn().mockReturnValue({ query: vi.fn().mockResolvedValue({ matches: [] }) }),
  })),
}))

// Stub axios (used by epidemiologicalAgent / IDSP / PubMed).
vi.mock('axios', () => ({
  default: { get: vi.fn().mockRejectedValue(new Error('network error')) },
}))

import { runNlpAgent } from '../../agents/nlpAgent'
import { runHypothesisAgent } from '../../agents/hypothesisAgent'
import { runLabAgent } from '../../agents/labAgent'
import { runDrugAgent } from '../../agents/drugAgent'
import { runTemporalAgent } from '../../agents/temporalAgent'
import { runEvidenceAgent } from '../../agents/evidenceAgent'
import { runImagingAgent } from '../../agents/imagingAgent'
import { runEpidemiologicalAgent } from '../../agents/epidemiologicalAgent'

const CTX = {
  caseId: 'CASE-TEST',
  patientId: 'PAT-TEST',
  clinicalNotes: 'Test notes',
  chiefComplaint: 'Test complaint',
  language: 'en-IN',
  vitals: null,
  labResults: [],
  medications: [],
  uploadedDocumentIds: [],
  patientHistory: { chronicConditions: [], allergies: [], pastCaseSummaries: [], age: 30, gender: 'other' },
  district: '',
  state: '',
}

const NLP_RESULT = {
  agentId: 'nlp' as const,
  status: 'complete' as const,
  confidence: 70,
  summary: 'NLP done',
  rawOutput: { symptoms: [], entities: [] },
  sourcesUsed: [],
  durationMs: 5,
}

const HYP_RESULT = {
  agentId: 'hypothesis' as const,
  status: 'complete' as const,
  confidence: 65,
  summary: 'Hypothesis done',
  rawOutput: { hypotheses: [] },
  sourcesUsed: [],
  durationMs: 5,
}

describe('agent error paths', () => {
  beforeEach(() => {
    mockCreate.mockRejectedValue(new Error('OpenAI rate limit'))
  })

  const expectErrorResult = (result: { status: string; errorMessage?: string }) => {
    expect(result.status).toBe('error')
    expect(result.errorMessage).toBeDefined()
  }

  it('nlpAgent returns error result on OpenAI failure', async () => {
    const result = await runNlpAgent(CTX)
    expectErrorResult(result)
  })

  it('hypothesisAgent returns error result on OpenAI failure', async () => {
    const result = await runHypothesisAgent(CTX, NLP_RESULT)
    expectErrorResult(result)
  })

  it('labAgent returns error result on OpenAI failure', async () => {
    const result = await runLabAgent(CTX, null)
    expectErrorResult(result)
  })

  it('drugAgent returns error result on OpenAI failure', async () => {
    const result = await runDrugAgent(CTX, HYP_RESULT)
    expectErrorResult(result)
  })

  it('temporalAgent returns error result on OpenAI failure', async () => {
    const result = await runTemporalAgent(CTX)
    expectErrorResult(result)
  })

  it('evidenceAgent returns error result on failure', async () => {
    const result = await runEvidenceAgent(CTX, HYP_RESULT)
    expectErrorResult(result)
  })

  it('imagingAgent returns error result on OpenAI failure', async () => {
    const result = await runImagingAgent(CTX, HYP_RESULT)
    expectErrorResult(result)
  })

  it('epidemiologicalAgent returns error result on network failure', async () => {
    const result = await runEpidemiologicalAgent(CTX)
    expectErrorResult(result)
  })
})
