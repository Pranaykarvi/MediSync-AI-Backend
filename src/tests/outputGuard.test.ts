import { describe, it, expect } from 'vitest'
import {
  sanitizeAssistantOutput,
  validateAdvisoryCloser,
  validateEmergencyDiagnosticLanguage,
  DOCTOR_LINE_ADVISORY,
} from '../voice/outputGuard'

describe('sanitizeAssistantOutput — patient-facing coverage (Task B.3)', () => {
  it('sanitizes banned diagnostic phrases for patient_intake', () => {
    const out = sanitizeAssistantOutput('You have dengue fever', 'patient_intake')
    expect(out).toContain('cannot provide a diagnosis')
  })

  it('now also sanitizes appointment_taker (Setu)', () => {
    const out = sanitizeAssistantOutput('You have dengue fever', 'appointment_taker')
    expect(out).toContain('cannot provide a diagnosis')
  })

  it('leaves doctor_line untouched', () => {
    const text = 'You have reviewed the differential diagnosis'
    expect(sanitizeAssistantOutput(text, 'doctor_line')).toBe(text)
  })
})

describe('validateAdvisoryCloser (Task B.1)', () => {
  it('appends the advisory closer to a doctor_line clinical response missing it', () => {
    const out = validateAdvisoryCloser('Consider anticoagulant therapy for this patient.', 'doctor_line')
    expect(out).toContain(DOCTOR_LINE_ADVISORY)
  })

  it('does not double-append if already present', () => {
    const text = `Consider therapy.\n\n${DOCTOR_LINE_ADVISORY}`
    const out = validateAdvisoryCloser(text, 'doctor_line')
    expect(out.split(DOCTOR_LINE_ADVISORY)).toHaveLength(2)
  })

  it('does not append when there is no clinical content', () => {
    const text = 'Hello doctor, which patient would you like to review?'
    expect(validateAdvisoryCloser(text, 'doctor_line')).toBe(text)
  })

  it('is a no-op for non doctor_line personas', () => {
    const text = 'Consider treatment options.'
    expect(validateAdvisoryCloser(text, 'patient_intake')).toBe(text)
  })
})

describe('validateEmergencyDiagnosticLanguage (Task B.2)', () => {
  it('replaces diagnostic language from a patient-facing persona', () => {
    const out = validateEmergencyDiagnosticLanguage('You have malaria, take rest', 'patient_intake')
    expect(out).toContain('Only a doctor can tell you what you have')
  })

  it('catches "this could be" style speculation', () => {
    const out = validateEmergencyDiagnosticLanguage('This could be a viral infection', 'appointment_taker')
    expect(out).toContain('Only a doctor can tell you')
  })

  it('does NOT false-positive on ordinary greetings ("This is Setu")', () => {
    const text = 'This is Setu, how can I help you today?'
    expect(validateEmergencyDiagnosticLanguage(text, 'appointment_taker')).toBe(text)
  })

  it('does NOT false-positive on scheduling speech ("that sounds like Tuesday")', () => {
    const text = 'That sounds like Tuesday works best for you.'
    expect(validateEmergencyDiagnosticLanguage(text, 'appointment_taker')).toBe(text)
  })

  it('is a no-op for clinician personas', () => {
    const text = 'You have three assigned patients today.'
    expect(validateEmergencyDiagnosticLanguage(text, 'doctor_line')).toBe(text)
  })
})
