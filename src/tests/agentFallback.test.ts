/**
 * Agent fallback path tests.
 * When OpenAI fails, agents use rule-based fallbacks and still return status 'complete'
 * (see callLLMJson in helpers.ts — failures log a warning and return null).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockCreate } = vi.hoisted(() => ({
  mockCreate: vi.fn(),
}))

vi.mock('../config/env', () => ({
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

vi.mock('openai', () => {
  return {
    default: vi.fn().mockImplementation(() => ({
      chat: { completions: { create: mockCreate } },
    })),
  }
})

vi.mock('@pinecone-database/pinecone', () => ({
  Pinecone: vi.fn().mockImplementation(() => ({
    index: vi.fn().mockReturnValue({ query: vi.fn().mockResolvedValue({ matches: [] }) }),
  })),
}))

vi.mock('axios', () => ({
  default: { get: vi.fn().mockRejectedValue(new Error('network error')) },
}))

import { runNlpAgent } from '../agents/nlpAgent'
import { runHypothesisAgent } from '../agents/hypothesisAgent'
import { runLabAgent } from '../agents/labAgent'
import { runDrugAgent } from '../agents/drugAgent'
import { runTemporalAgent } from '../agents/temporalAgent'
import { runEvidenceAgent } from '../agents/evidenceAgent'
import { runImagingAgent } from '../agents/imagingAgent'
import { runEpidemiologicalAgent } from '../agents/epidemiologicalAgent'

const CTX = {
  caseId: 'CASE-TEST',
  patientId: 'PAT-TEST',
  clinicalNotes: 'Patient has fever and cough for three days',
  chiefComplaint: 'Fever and cough',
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
  rawOutput: { symptoms: [{ name: 'fever', negated: false }] },
  sourcesUsed: [],
  durationMs: 5,
}

const HYP_RESULT = {
  agentId: 'hypothesis' as const,
  status: 'complete' as const,
  confidence: 65,
  summary: 'Hypothesis done',
  rawOutput: { hypotheses: [{ condition: 'Viral URI', confidence: 60 }] },
  sourcesUsed: [],
  durationMs: 5,
}

describe('agent fallback paths (OpenAI unavailable)', () => {
  beforeEach(() => {
    mockCreate.mockRejectedValue(new Error('OpenAI rate limit'))
  })

  const expectFallbackComplete = (result: { status: string; errorMessage?: string }) => {
    expect(result.status).toBe('complete')
    expect(result.errorMessage).toBeUndefined()
  }

  it('nlpAgent falls back to rule-based symptom extraction on OpenAI failure', async () => {
    const result = await runNlpAgent(CTX)
    expectFallbackComplete(result)
    expect(result.rawOutput).toBeTruthy()
  })

  it('hypothesisAgent falls back on OpenAI failure', async () => {
    const result = await runHypothesisAgent(CTX, NLP_RESULT)
    expectFallbackComplete(result)
  })

  it('labAgent falls back on OpenAI failure', async () => {
    // Needs at least one lab row — with no lab data the agent deliberately skips.
    const labCtx = {
      ...CTX,
      labResults: [
        { panel: 'Metabolic', name: 'Glucose', value: 110, unit: 'mg/dL', flag: 'unknown' as const },
      ],
    }
    const result = await runLabAgent(labCtx, null)
    expectFallbackComplete(result)
  })

  it('drugAgent falls back on OpenAI failure', async () => {
    const result = await runDrugAgent(CTX, HYP_RESULT)
    expectFallbackComplete(result)
  })

  it('temporalAgent falls back on OpenAI failure', async () => {
    const result = await runTemporalAgent(CTX)
    expectFallbackComplete(result)
  })

  it('evidenceAgent falls back on failure', async () => {
    const result = await runEvidenceAgent(CTX, HYP_RESULT)
    expectFallbackComplete(result)
  })

  it('imagingAgent falls back on OpenAI failure', async () => {
    const result = await runImagingAgent(CTX, HYP_RESULT)
    expectFallbackComplete(result)
  })

  it('epidemiologicalAgent falls back on network failure', async () => {
    const result = await runEpidemiologicalAgent(CTX)
    expectFallbackComplete(result)
  })
})
