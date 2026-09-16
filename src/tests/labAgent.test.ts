/**
 * Lab normaliser + Lab Correlation Agent tests.
 *
 * Regression cover for the crash where wizard/OCR lab rows (key `testName`, string
 * values, `refLow`/`refHigh`, blank rows) reached the agent and blew up on
 * `lab.testName.toLowerCase()`. normalizeLabs() now canonicalises the input and the
 * agent consumes NormalizedLab only.
 *
 * OpenAI/Pinecone/axios are mocked so callLLMJson falls back to the rule-based path
 * (see agentFallback.test.ts for the same pattern).
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('../config/env', () => ({
  env: {
    OPENAI_MODEL: 'gpt-4o-mini-test',
    OPENAI_API_KEY: 'sk-test',
    PINECONE_API_KEY: undefined,
    NODE_ENV: 'test',
  },
}))

vi.mock('openai', () => ({
  default: vi.fn().mockImplementation(() => ({
    chat: { completions: { create: vi.fn().mockRejectedValue(new Error('no llm in test')) } },
  })),
}))

import { normalizeLabs } from '../lib/labs'
import { runLabAgent } from '../agents/labAgent'
import type { AgentContext, NormalizedLab } from '../agents/types'

function ctx(labResults: NormalizedLab[]): AgentContext {
  return {
    caseId: 'CASE-LAB',
    patientId: 'PAT-LAB',
    clinicalNotes: '',
    chiefComplaint: 'Routine screening',
    language: 'en-IN',
    vitals: null,
    labResults,
    medications: [],
    uploadedDocumentIds: [],
    uploadedDocuments: [],
    patientHistory: {
      chronicConditions: [],
      allergies: [],
      pastCaseSummaries: [],
      age: 45,
      gender: 'male',
    },
    district: '',
    state: '',
  }
}

describe('normalizeLabs', () => {
  it('flattens panel-nested input', () => {
    const out = normalizeLabs([
      {
        panel: 'Lipid Profile',
        results: [
          { testName: 'TC', value: '262', refHigh: 200 },
          { testName: 'LDL', value: '159.8', refHigh: 100 },
        ],
      },
    ])
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ panel: 'Lipid Profile', name: 'TC', value: 262 })
    expect(out[1]).toMatchObject({ panel: 'Lipid Profile', name: 'LDL', value: 159.8 })
  })

  it('supports the panel-map form { CBC: [...] }', () => {
    const out = normalizeLabs({
      CBC: [{ testName: 'Hemoglobin', value: '13.2', unit: 'g/dL' }],
    })
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ panel: 'CBC', name: 'Hemoglobin', value: 13.2 })
  })

  it('drops blank rows (no name, or blank/non-numeric value)', () => {
    const out = normalizeLabs([
      { testName: 'TC', value: '262', refHigh: 200 },
      { testName: '', value: '150' }, // no name
      { testName: 'WBC', value: '' }, // blank value
      { testName: 'ESR', value: 'pending' }, // non-numeric
    ])
    expect(out).toHaveLength(1)
    expect(out[0].name).toBe('TC')
  })

  it('derives flag from the reference range when flag is absent', () => {
    const [high] = normalizeLabs([{ name: 'TC', value: 262, refHigh: 200 }])
    const [low] = normalizeLabs([{ name: 'HDL', value: 20, refLow: 40 }])
    const [normal] = normalizeLabs([{ name: 'Na', value: 140, refLow: 135, refHigh: 145 }])
    expect(high.flag).toBe('high')
    expect(low.flag).toBe('low')
    expect(normal.flag).toBe('normal')
  })

  it("returns 'unknown' flag when there is no flag and no reference range", () => {
    const [row] = normalizeLabs([{ name: 'NS1 Antigen', value: 1 }])
    expect(row.flag).toBe('unknown')
  })

  it('honours an explicit flag/status (lowercased)', () => {
    const [row] = normalizeLabs([{ name: 'Platelets', value: 30, status: 'CRITICAL' }])
    expect(row.flag).toBe('critical')
  })

  it('coerces numeric strings to numbers', () => {
    const [row] = normalizeLabs([{ testName: 'TG', value: '202', refHigh: '150' }])
    expect(typeof row.value).toBe('number')
    expect(row.value).toBe(202)
    expect(row.refHigh).toBe(150)
    expect(row.flag).toBe('high')
  })

  it('accepts key aliases (parameter / referenceMax)', () => {
    const [row] = normalizeLabs([{ parameter: 'LDL', value: 159.8, referenceMax: 100 }])
    expect(row).toMatchObject({ name: 'LDL', value: 159.8, refHigh: 100, flag: 'high' })
  })

  it('returns [] for null / undefined / junk input', () => {
    expect(normalizeLabs(null)).toEqual([])
    expect(normalizeLabs(undefined)).toEqual([])
    expect(normalizeLabs('not labs')).toEqual([])
    expect(normalizeLabs([null, undefined, 42, 'x'])).toEqual([])
  })
})

describe('runLabAgent', () => {
  const LIPIDS = normalizeLabs([
    { testName: 'TC', value: '262', unit: 'mg/dL', refHigh: 200 },
    { testName: 'LDL', value: '159.8', unit: 'mg/dL', refHigh: 100 },
    { testName: 'TG', value: '202', unit: 'mg/dL', refHigh: 150 },
  ])

  it('does not throw on malformed rows and completes', async () => {
    const labs = normalizeLabs([
      { foo: 'bar' },
      null,
      { testName: 'TC', value: '262', refHigh: 200 },
    ])
    const result = await runLabAgent(ctx(labs), null)
    expect(result.status).toBe('complete')
  })

  it('flags TC 262, LDL 159.8 and TG 202 as high', async () => {
    const result = await runLabAgent(ctx(LIPIDS), null)
    expect(result.status).toBe('complete')
    const flags = result.rawOutput.flags as string[]
    for (const name of ['TC', 'LDL', 'TG']) {
      expect(flags.some((f) => f.includes(name) && f.includes('high'))).toBe(true)
    }
  })

  it('skips (excluded from consensus, no fabricated confidence) when there is no lab data', async () => {
    const result = await runLabAgent(ctx([]), null)
    expect(result.status).toBe('error')
    expect(result.confidence).toBe(0)
    expect(result.summary).toMatch(/skipped/i)
  })
})
