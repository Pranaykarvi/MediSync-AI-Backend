import axios from 'axios'
import { withResilience } from '../lib/withResilience'
import { env } from '../config/env'
import { logger } from '../lib/logger'
import { repository } from '../db/repository'
import type { Patient } from '../types/patient'

export interface ABHAPatientRecord {
  abhaId: string
  name: string
  gender: string
  dateOfBirth: string
  contact?: string
}

const ABHA_PATTERN = /^\d{2}-\d{4}-\d{4}-\d{4}$/

export function isValidAbhaId(abhaId: string): boolean {
  return ABHA_PATTERN.test(abhaId)
}

export async function fetchABHAPatientRecord(abhaId: string): Promise<ABHAPatientRecord | null> {
  if (!isValidAbhaId(abhaId)) {
    return null
  }

  if (!env.ABDM_CLIENT_ID || !env.ABDM_CLIENT_SECRET) {
    const local = await repository.getPatientByAbhaId(abhaId)
    if (local && typeof local === 'object' && 'name' in local) {
      const patient = local as Patient
      return {
        abhaId,
        name: patient.name,
        gender: patient.gender,
        dateOfBirth: patient.dateOfBirth ?? '',
        contact: patient.contact,
      }
    }
    return null
  }

  try {
    const response = await withResilience(
      () =>
        axios.get<{ profile?: ABHAPatientRecord }>(
          `${env.ABDM_BASE_URL}/v1/abha/${abhaId}/profile`,
          {
            headers: {
              'X-CM-ID': env.ABDM_CLIENT_ID,
              Authorization: `Bearer ${env.ABDM_CLIENT_SECRET}`,
            },
            timeout: 10_000,
          }
        ),
      { timeoutMs: 10_000, retries: 2, circuitKey: 'abdm', fallback: null }
    )
    return response?.data.profile ?? null
  } catch (error) {
    logger.warn('ABDM lookup failed', {
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}
