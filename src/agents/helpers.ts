import { openai, isOpenAIConfigured, MODELS } from '../config/openai'
import { logger } from '../lib/logger'
import { withResilience } from '../lib/withResilience'
import type { AgentId } from '../types/agent'
import type { AgentResult } from './types'

export async function callLLMJson(
  systemPrompt: string,
  userPrompt: string
): Promise<Record<string, unknown> | null> {
  if (!isOpenAIConfigured || !openai) {
    return null
  }
  const client = openai

  const response = await withResilience(
    () =>
      client.chat.completions.create({
        model: MODELS.chat,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.2,
      }),
    { timeoutMs: 30_000, retries: 2, circuitKey: 'openai', fallback: null }
  )

  if (!response) {
    logger.warn('OpenAI call failed, using rule-based fallback')
    return null
  }

  try {
    const content = response.choices[0]?.message?.content
    if (!content) return null
    return JSON.parse(content) as Record<string, unknown>
  } catch (error) {
    logger.warn('OpenAI response parse failed, using rule-based fallback', {
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

export function completeResult(
  agentId: AgentId,
  confidence: number,
  summary: string,
  rawOutput: Record<string, unknown>,
  sourcesUsed: string[],
  durationMs: number
): AgentResult {
  return {
    agentId,
    status: 'complete',
    confidence,
    summary,
    rawOutput,
    sourcesUsed,
    durationMs,
  }
}

export function errorResult(
  agentId: AgentId,
  errorMessage: string,
  durationMs: number
): AgentResult {
  return {
    agentId,
    status: 'error',
    confidence: 0,
    summary: 'Agent encountered an error',
    rawOutput: {},
    sourcesUsed: [],
    errorMessage,
    durationMs,
  }
}

export function extractSymptoms(text: string): string[] {
  const keywords = [
    'fever',
    'cough',
    'breathlessness',
    'headache',
    'chest pain',
    'abdominal pain',
    'vomiting',
    'diarrhea',
    'rigors',
    'myalgia',
    'rash',
    'jaundice',
    'seizure',
    'confusion',
  ]
  const lower = text.toLowerCase()
  return keywords.filter((k) => lower.includes(k))
}

export function complaintToDiagnoses(complaint: string, state: string): DiagnosisHypothesisLite[] {
  const lower = `${complaint} ${state}`.toLowerCase()
  const candidates: DiagnosisHypothesisLite[] = []

  if (/fever|rigor|malaria|platelet/.test(lower)) {
    candidates.push({
      rank: 1,
      diagnosisName: 'Plasmodium falciparum malaria',
      icdCode: '1F40.0',
      confidence: 72,
    })
    candidates.push({
      rank: 2,
      diagnosisName: 'Dengue fever',
      icdCode: '1D2Z',
      confidence: 65,
    })
  }
  if (/breath|cough|pneumonia|copd/.test(lower)) {
    candidates.push({
      rank: candidates.length + 1,
      diagnosisName: 'Community-acquired pneumonia',
      icdCode: 'CA40.0',
      confidence: 70,
    })
  }
  if (/chest pain|stemi|troponin/.test(lower)) {
    candidates.push({
      rank: candidates.length + 1,
      diagnosisName: 'Acute ST elevation myocardial infarction',
      icdCode: 'CA01.1',
      confidence: 78,
    })
  }
  if (/abdominal|jaundice|hepat/.test(lower)) {
    candidates.push({
      rank: candidates.length + 1,
      diagnosisName: 'Acute hepatitis A',
      icdCode: '1E50.0',
      confidence: 60,
    })
  }

  if (candidates.length === 0) {
    candidates.push({
      rank: 1,
      diagnosisName: 'Undifferentiated febrile illness',
      icdCode: 'MG26',
      confidence: 45,
    })
  }

  return candidates.slice(0, 5).map((c, i) => ({ ...c, rank: i + 1 }))
}

export interface DiagnosisHypothesisLite {
  rank: number
  diagnosisName: string
  icdCode: string
  confidence: number
}
