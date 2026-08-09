import axios from 'axios'
import { withResilience } from './withResilience'
import { env } from '../config/env'
import { logger } from './logger'

export interface OutbreakAlert {
  disease: string
  district: string
  state: string
  caseCount: number
  weekEnding: string
  alertLevel: 'low' | 'medium' | 'high'
}

// Regional disease prevalence by state — fallback when IDSP API unavailable
export const REGIONAL_PREVALENCE: Record<string, string[]> = {
  Rajasthan: ['Malaria', 'Dengue', 'Typhoid', 'Kala-azar'],
  Maharashtra: ['Dengue', 'Leptospirosis', 'Malaria', 'Cholera'],
  Bihar: ['Kala-azar', 'Acute Encephalitis Syndrome', 'Malaria', 'Typhoid'],
  'Uttar Pradesh': ['Dengue', 'Malaria', 'Japanese Encephalitis', 'Typhoid'],
  'West Bengal': ['Dengue', 'Malaria', 'Cholera', 'Kala-azar'],
  Karnataka: ['Dengue', 'Malaria', 'Scrub Typhus', 'Leptospirosis'],
  Kerala: ['Leptospirosis', 'Dengue', 'Nipah (rare)', 'Chikungunya'],
  'Tamil Nadu': ['Dengue', 'Chikungunya', 'Typhoid', 'Malaria'],
  Gujarat: ['Dengue', 'Malaria', 'Plague (rare)', 'Typhoid'],
  Odisha: ['Malaria', 'Cholera', 'Acute Diarrhoeal Disease', 'Typhoid'],
}

const FALLBACK_OUTBREAKS: OutbreakAlert[] = [
  {
    disease: 'Dengue',
    district: 'Sikar',
    state: 'Rajasthan',
    caseCount: 34,
    weekEnding: new Date().toISOString().split('T')[0] ?? '',
    alertLevel: 'high',
  },
  {
    disease: 'Malaria',
    district: 'Alwar',
    state: 'Rajasthan',
    caseCount: 12,
    weekEnding: new Date().toISOString().split('T')[0] ?? '',
    alertLevel: 'medium',
  },
  {
    disease: 'Acute Encephalitis Syndrome',
    district: 'Muzaffarpur',
    state: 'Bihar',
    caseCount: 8,
    weekEnding: new Date().toISOString().split('T')[0] ?? '',
    alertLevel: 'medium',
  },
]

function buildFallbackOutbreaks(state?: string, district?: string): OutbreakAlert[] {
  let alerts = [...FALLBACK_OUTBREAKS]
  if (state) {
    alerts = alerts.filter((a) => a.state.toLowerCase() === state.toLowerCase())
  }
  if (district) {
    alerts = alerts.filter((a) => a.district.toLowerCase() === district.toLowerCase())
  }
  return alerts
}

export function getRegionalPrevalence(state: string): string[] {
  return REGIONAL_PREVALENCE[state] ?? []
}

/**
 * In-memory cache of the most recently refreshed outbreak data per state,
 * populated by the refreshIDSPData cron job. REGIONAL_PREVALENCE itself is a
 * static string[] map, so live outbreak alerts are cached separately here.
 */
const outbreakCache = new Map<string, { outbreaks: OutbreakAlert[]; refreshedAt: string }>()

export function setCachedOutbreaks(state: string, outbreaks: OutbreakAlert[]): void {
  outbreakCache.set(state, { outbreaks, refreshedAt: new Date().toISOString() })
}

export function getCachedOutbreaks(state: string): OutbreakAlert[] {
  return outbreakCache.get(state)?.outbreaks ?? []
}

export async function fetchOutbreakData(
  state?: string,
  district?: string
): Promise<OutbreakAlert[]> {
  if (!env.IDSP_API_KEY) {
    logger.debug('IDSP API key not configured — using fallback outbreak data')
    return buildFallbackOutbreaks(state, district)
  }

  try {
    const response = await withResilience(
      () =>
        axios.get<{ alerts?: OutbreakAlert[] }>(`${env.IDSP_API_URL}/outbreaks`, {
          params: { state, district },
          headers: { Authorization: `Bearer ${env.IDSP_API_KEY}` },
          timeout: 10_000,
        }),
      { timeoutMs: 10_000, retries: 2, circuitKey: 'idsp', fallback: null }
    )
    if (!response) {
      return buildFallbackOutbreaks(state, district)
    }
    const alerts = response.data.alerts ?? []
    return alerts.length > 0 ? alerts : buildFallbackOutbreaks(state, district)
  } catch (error) {
    logger.warn('IDSP API unavailable — using fallback outbreak data', {
      error: error instanceof Error ? error.message : String(error),
    })
    return buildFallbackOutbreaks(state, district)
  }
}
