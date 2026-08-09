/**
 * Tests for Phase 1 agent-system fixes:
 *  - evidence + drug warnings wired into consensus differential (Task 1.2)
 *  - imaging agent uses OCR text when available (Task 1.3)
 *  - per-case mutex serializes concurrent work (Task 1.6)
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('../config/env', () => ({
  env: { OPENAI_MODEL: 'gpt-4o-mini-test', NODE_ENV: 'test', PIPELINE_TIMEOUT_MS: 45_000 },
}))
vi.mock('../config/openai', () => ({
  openai: null,
  isOpenAIConfigured: false,
  MODELS: { chat: 'gpt-4o-mini-test', embedding: 'text-embedding-3-small' },
}))
vi.mock('../db/repository', () => ({ repository: {} }))
vi.mock('../services/auditService', () => ({ log: vi.fn() }))

import { buildConsensusDifferential } from '../agents/orchestrator'
import { runImagingAgent } from '../agents/imagingAgent'
import { withCaseLock } from '../lib/caseLock'
import type { AgentId } from '../types/agent'
import type { AgentResult, AgentContext } from '../agents/types'

const mkResult = (
  agentId: string,
  confidence: number,
  rawOutput: Record<string, unknown> = {}
): AgentResult => ({
  agentId: agentId as AgentId,
  status: 'complete',
  confidence,
  summary: agentId,
  rawOutput,
  sourcesUsed: [],
  durationMs: 5,
})

const baseContext: AgentContext = {
  caseId: 'CASE-1',
  patientId: 'PAT-1',
  clinicalNotes: '',
  chiefComplaint: 'fever',
  language: 'en-IN',
  vitals: null,
  labResults: [],
  medications: [],
  uploadedDocumentIds: [],
  uploadedDocuments: [],
  patientHistory: {
    chronicConditions: [],
    allergies: [],
    pastCaseSummaries: [],
    age: 40,
    gender: 'male',
  },
  district: '',
  state: '',
}

describe('consensus differential wiring (Task 1.2)', () => {
  it('wires evidence agent output into supportingEvidence by diagnosis name', () => {
    const hypothesis = mkResult('hypothesis', 70, {
      hypotheses: [{ rank: 1, diagnosisName: 'Dengue fever', icdCode: '1D2Z', confidence: 70 }],
    })
    const evidence = mkResult('evidence', 60, {
      evidence_by_diagnosis: {
        'Dengue fever': [
          {
            source: 'WHO Dengue Guidelines',
            sourceType: 'guideline',
            qualityLevel: 'high',
            excerpt: 'NS1 antigen testing...',
            url: 'https://example.org',
            publishedYear: 2023,
          },
        ],
      },
    })
    const results = new Map<AgentId, AgentResult>([
      ['hypothesis', hypothesis],
      ['evidence', evidence],
    ])

    const [top] = buildConsensusDifferential(hypothesis, results, [])
    expect(top!.supportingEvidence).toHaveLength(1)
    expect(top!.supportingEvidence[0]!.source).toBe('WHO Dengue Guidelines')
    expect(top!.supportingEvidence[0]!.qualityLevel).toBe('high')
  })

  it('wires drug agent warnings into every candidate', () => {
    const hypothesis = mkResult('hypothesis', 70, {
      hypotheses: [{ rank: 1, diagnosisName: 'Malaria', icdCode: '1F40', confidence: 70 }],
    })
    const drug = mkResult('drug', 50, {
      warnings: [
        {
          severity: 'critical',
          drug1: 'Chloroquine',
          drug2: 'Azithromycin',
          description: 'QT prolongation risk',
          recommendation: 'Avoid combination',
        },
      ],
    })
    const results = new Map<AgentId, AgentResult>([
      ['hypothesis', hypothesis],
      ['drug', drug],
    ])

    const [top] = buildConsensusDifferential(hypothesis, results, [])
    expect(top!.drugWarnings).toHaveLength(1)
    expect(top!.drugWarnings[0]!.severity).toBe('critical')
    expect(top!.drugWarnings[0]!.drug1).toBe('Chloroquine')
  })

  it('leaves evidence/warnings empty when those agents did not run', () => {
    const hypothesis = mkResult('hypothesis', 70, {
      hypotheses: [{ rank: 1, diagnosisName: 'Pneumonia', icdCode: 'CA40', confidence: 70 }],
    })
    const [top] = buildConsensusDifferential(
      hypothesis,
      new Map<AgentId, AgentResult>([['hypothesis', hypothesis]]),
      []
    )
    expect(top!.supportingEvidence).toEqual([])
    expect(top!.drugWarnings).toEqual([])
  })
})

describe('imaging agent OCR usage (Task 1.3)', () => {
  it('returns confidence 0 when documents have no completed OCR', async () => {
    const result = await runImagingAgent({
      ...baseContext,
      uploadedDocumentIds: ['DOC-1'],
      uploadedDocuments: [{ id: 'DOC-1', fileType: 'pdf', ocrStatus: 'pending' }],
    })
    expect(result.confidence).toBe(0)
    expect(result.summary).toMatch(/pending OCR/i)
  })

  it('produces a real (non-zero) analysis when OCR text is available', async () => {
    const result = await runImagingAgent({
      ...baseContext,
      uploadedDocumentIds: ['DOC-1'],
      uploadedDocuments: [
        {
          id: 'DOC-1',
          fileType: 'pdf',
          ocrStatus: 'complete',
          ocrText: 'Chest X-ray: right lower lobe consolidation consistent with pneumonia.',
        },
      ],
    })
    expect(result.confidence).toBeGreaterThan(0)
    expect(result.sourcesUsed).toContain('ocr_text')
  })

  it('returns confidence 0 with no documents at all', async () => {
    const result = await runImagingAgent(baseContext)
    expect(result.confidence).toBe(0)
  })
})

describe('per-case mutex (Task 1.6)', () => {
  it('serializes work for the same caseId', async () => {
    const order: string[] = []
    const slow = () =>
      new Promise<void>((resolve) =>
        setTimeout(() => {
          order.push('slow')
          resolve()
        }, 30)
      )
    const fast = async () => {
      order.push('fast')
    }

    await Promise.all([
      withCaseLock('CASE-X', slow),
      withCaseLock('CASE-X', fast),
    ])

    // Even though `fast` is quicker, it must wait for `slow` to finish first.
    expect(order).toEqual(['slow', 'fast'])
  })

  it('runs different caseIds concurrently', async () => {
    const order: string[] = []
    await Promise.all([
      withCaseLock('A', () => new Promise<void>((r) => setTimeout(() => { order.push('A'); r() }, 30))),
      withCaseLock('B', async () => { order.push('B') }),
    ])
    // B (different case) does not wait for A.
    expect(order[0]).toBe('B')
  })

  it('a rejected holder does not deadlock the next caller', async () => {
    await expect(withCaseLock('C', async () => { throw new Error('boom') })).rejects.toThrow('boom')
    await expect(withCaseLock('C', async () => 'ok')).resolves.toBe('ok')
  })
})
