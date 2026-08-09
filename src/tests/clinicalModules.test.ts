import { describe, it, expect } from 'vitest'
import {
  timiScore,
  curb65,
  glasgowComaScale,
  computeClinicalScore,
} from '../voice/clinical/clinicalScores'
import { normalizeDrugMention } from '../voice/clinical/drugNormalization'
import { parseVitals, parseLabResults } from '../voice/clinical/clinicalParsers'
import { searchIcd11ByText } from '../voice/clinical/icdSearch'
import { routeSymptomToSpecialty } from '../voice/clinical/specialtyRouting'

describe('clinicalScores', () => {
  it('TIMI sums booleans correctly and low band', () => {
    const r = timiScore({ age65: true, positiveMarker: true })
    expect(r.scoreValue).toBe(2)
    expect(r.scoreType).toBe('TIMI')
    expect(r.interpretation).toContain('TIMI 2')
  })

  it('TIMI high band mentions high risk', () => {
    const r = timiScore({
      age65: true,
      threeCadRiskFactors: true,
      knownCad50: true,
      stDeviation: true,
    })
    expect(r.scoreValue).toBe(4)
    expect(r.interpretation.toLowerCase()).toContain('high risk')
  })

  it('CURB-65 is severe at 3', () => {
    const r = curb65({ confusion: true, urea7: true, respRate30: true })
    expect(r.scoreValue).toBe(3)
    expect(r.interpretation.toLowerCase()).toContain('severe')
  })

  it('GCS totals and severity', () => {
    const r = glasgowComaScale({ eye: 1, verbal: 2, motor: 4 })
    expect(r.scoreValue).toBe(7)
    expect(r.interpretation.toLowerCase()).toContain('severe')

    const normal = glasgowComaScale({})
    expect(normal.scoreValue).toBe(15)
    expect(normal.interpretation.toLowerCase()).toContain('mild')
  })

  it('computeClinicalScore coerces loose data', () => {
    const r = computeClinicalScore('TIMI', { age65: 'yes', positiveMarker: 1 })
    expect(r.scoreValue).toBe(2)
  })
})

describe('drugNormalization', () => {
  it('expands "tab para 500 bd"', () => {
    const { normalized } = normalizeDrugMention('tab para 500 bd')
    expect(normalized).toContain('Tablet')
    expect(normalized).toContain('twice daily')
  })

  it('flags an unusually high mg dose', () => {
    const { flags } = normalizeDrugMention('tab paracetamol 5000mg od')
    expect(flags.some((f) => f.includes('CHECK DOSE'))).toBe(true)
  })
})

describe('clinicalParsers', () => {
  it('parseVitals flags hypoxia and parses BP', () => {
    const v = parseVitals('BP 150 over 95, pulse 112, SpO2 88%')
    expect(v.bpSystolic).toBe(150)
    expect(v.bpDiastolic).toBe(95)
    expect(v.heartRate).toBe(112)
    expect(v.spo2).toBe(88)
    expect(v.pulsePressure).toBe(55)
    expect(v.criticalFlags.some((f) => f.toLowerCase().includes('hypoxia'))).toBe(true)
  })

  it('parseLabResults classifies troponin as elevated', () => {
    const labs = parseLabResults('troponin 0.8')
    const trop = labs.find((l) => l.name.toLowerCase().includes('troponin'))
    expect(trop).toBeDefined()
    expect(['high', 'critical']).toContain(trop?.status)
  })
})

describe('icdSearch', () => {
  it('returns matches for a keyword', () => {
    const results = searchIcd11ByText('dengue')
    expect(results.length).toBeGreaterThan(0)
    expect(results[0].name.toLowerCase()).toContain('dengue')
  })
})

describe('specialtyRouting', () => {
  it('redirects chest pain + breathing difficulty to emergency', () => {
    const r = routeSymptomToSpecialty('chest pain and difficulty breathing')
    expect(r.emergencyRedirect).toBe(true)
    expect(r.urgency).toBe('emergency')
    expect(r.reason).toContain('108')
  })

  it('routes joint pain to Rheumatology', () => {
    expect(routeSymptomToSpecialty('joint pain').specialty).toBe('Rheumatology')
  })
})
