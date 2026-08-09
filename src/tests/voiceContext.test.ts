import { describe, it, expect } from 'vitest'
import { buildClinicalContext, type ClinicalContext } from '../voice/contextBuilder'
import { canAccessRoute, apiPathToAppRoute } from '../lib/permissions'

const baseContext: ClinicalContext = {
  patient: { name: 'Sunita Devi', age: 34, gender: 'F', language: 'hi-IN' },
  case: {
    id: 'case-123',
    chiefComplaint: 'Fever 3 days, headache',
    triageLevel: 'orange',
    status: 'active',
    department: 'General Medicine',
  },
  differential: [
    {
      diagnosisName: 'Dengue fever',
      confidence: 0.87,
      icdCode: '1D2Z',
      supportingEvidence: [{ excerpt: 'Platelets 44K' }, { excerpt: 'IDSP dengue alert' }],
      drugWarnings: [{ description: 'Avoid NSAIDs in suspected dengue', severity: 'critical' }],
    },
    { diagnosisName: 'Enteric fever', confidence: 0.41, icdCode: '1A07' },
  ],
  recentEvents: [
    { eventType: 'lab_result_added', summary: 'CBC platelets 44K', recordedAt: '2026-08-01T10:00:00Z' },
  ],
  documents: [{ name: 'cbc.pdf', type: 'pdf', ocrText: 'Platelet count 44000', uploadedAt: '2026-08-01T09:00:00Z' }],
  activeAlerts: [{ type: 'critical_value', message: 'Platelets critically low', severity: 'critical' }],
  medications: [{ name: 'Paracetamol', dosage: '500mg', frequency: 'TDS' }],
  labResults: [{ name: 'Platelets', value: 44000, unit: '/uL', status: 'critical' }],
}

describe('buildClinicalContext', () => {
  it('renders patient identity, complaint and triage', () => {
    const out = buildClinicalContext(baseContext)
    expect(out).toContain('PATIENT: Sunita Devi, 34 F')
    expect(out).toContain('CHIEF COMPLAINT: Fever 3 days, headache')
    expect(out).toContain('TRIAGE: orange')
    expect(out).toContain('CASE ID: case-123')
  })

  it('renders active alerts, medications and labs with flags', () => {
    const out = buildClinicalContext(baseContext)
    expect(out).toContain('ACTIVE ALERTS:')
    expect(out).toContain('critical_value: Platelets critically low [critical]')
    expect(out).toContain('Paracetamol 500mg TDS')
    expect(out).toContain('Platelets: 44000 /uL [CRITICAL]')
  })

  it('renders the differential with confidence as a percentage and ICD codes', () => {
    const out = buildClinicalContext(baseContext)
    expect(out).toContain('1. Dengue fever — 87% confidence (ICD: 1D2Z)')
    expect(out).toContain('Supporting: Platelets 44K; IDSP dengue alert')
    expect(out).toContain('Drug: Avoid NSAIDs in suspected dengue')
  })

  it('omits empty sections gracefully', () => {
    const minimal: ClinicalContext = {
      patient: { name: 'Test Patient' },
      case: { id: 'c1' },
      differential: [],
      recentEvents: [],
      documents: [],
      activeAlerts: [],
      medications: [],
      labResults: [],
    }
    const out = buildClinicalContext(minimal)
    expect(out).toContain('PATIENT: Test Patient')
    expect(out).not.toContain('ACTIVE ALERTS:')
    expect(out).not.toContain('DIFFERENTIAL DIAGNOSIS')
    expect(out).not.toContain('LAB RESULTS:')
  })
})

describe('voice RBAC — every clinical role reaches a voice agent', () => {
  it('maps /voice API paths to the dedicated /app/voice policy', () => {
    expect(apiPathToAppRoute('/api/v1/voice/sessions')).toBe('/app/voice')
    expect(apiPathToAppRoute('/api/v1/voice/preflight/case-1')).toBe('/app/voice')
  })

  it('grants voice access to all five clinical roles', () => {
    for (const role of [
      'hospital_admin',
      'doctor',
      'nurse',
      'front_desk',
      'community_health_worker',
    ] as const) {
      expect(canAccessRoute(role, '/app/voice')).toBe(true)
    }
  })
})
