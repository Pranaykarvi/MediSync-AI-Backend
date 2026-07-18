import { describe, it, expect } from 'vitest'
import {
  assertToolAccess,
  appointmentTakerCannotReachClinicalTools,
  isToolAllowedForPersona,
  PERSONA_ALLOWED_TOOLS,
} from '../voice/tools'
import { PERSONA_REGISTRY, VOICE_PERSONAS } from '../voice/personas'
import {
  containsBannedDiagnosticPhrase,
  sessionTranscriptPassesBannedCheck,
} from '../voice/outputGuard'

describe('voice persona RBAC', () => {
  it('scopes tools per persona at the RBAC layer', () => {
    expect(isToolAllowedForPersona('patient_intake', 'submitSymptomIntake')).toBe(true)
    expect(isToolAllowedForPersona('patient_intake', 'bookAppointment')).toBe(false)
    expect(isToolAllowedForPersona('doctor_dictation', 'appendClinicalNoteDraft')).toBe(true)
    expect(isToolAllowedForPersona('appointment_taker', 'checkAvailability')).toBe(true)
  })

  it('blocks appointment_taker from clinical/case tools', () => {
    expect(appointmentTakerCannotReachClinicalTools('appointment_taker')).toBe(true)
    expect(() => assertToolAccess('appointment_taker', 'triggerPipeline')).toThrow()
    expect(() => assertToolAccess('appointment_taker', 'createDraftCase')).toThrow()
    expect(() => assertToolAccess('appointment_taker', 'queryPatientHistory')).toThrow()
    expect(() => assertToolAccess('appointment_taker', 'searchPatientVault')).toThrow()
  })

  it('exposes branded persona display names', () => {
    expect(VOICE_PERSONAS.patient_intake.displayName).toBe('Aarogya')
    expect(VOICE_PERSONAS.appointment_taker.displayName).toBe('Setu')
    expect(VOICE_PERSONAS.doctor_dictation.displayName).toBe('MediSync Scribe')
  })

  it('uses one runtime registry with four persona configs', () => {
    expect(PERSONA_REGISTRY).toHaveLength(4)
    expect(Object.keys(VOICE_PERSONAS).sort()).toEqual([
      'appointment_taker',
      'doctor_dictation',
      'doctor_line',
      'patient_intake',
    ])
    expect(PERSONA_ALLOWED_TOOLS.patient_intake).not.toEqual(PERSONA_ALLOWED_TOOLS.appointment_taker)
  })
})

describe('patient intake output guard', () => {
  it('flags banned diagnostic phrases in assistant speech', () => {
    expect(containsBannedDiagnosticPhrase('You likely have dengue fever')).toBeTruthy()
    expect(containsBannedDiagnosticPhrase('What symptoms are you experiencing?')).toBeNull()
  })

  it('passes banned-phrase check on safe intake transcripts', () => {
    const transcript = [
      { speaker: 'assistant', text: 'Please describe your symptoms and how long they have lasted.' },
      { speaker: 'user', text: 'Fever for two days' },
      { speaker: 'assistant', text: 'Thank you. I have recorded this for your doctor to review.' },
    ]
    expect(sessionTranscriptPassesBannedCheck(transcript)).toBe(true)
  })
})
