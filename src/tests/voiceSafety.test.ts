import { describe, it, expect } from 'vitest'
import { checkSafetyInterrupt, CRITICAL_SAFETY_PATTERNS } from '../voice/safety'

const CRITICAL_TRANSCRIPTS = [
  'I have severe chest pain radiating to my arm',
  "I can't breathe properly since morning",
  'My father passed out and is unconscious',
  'I am having suicidal thoughts',
  'I am pregnant and having severe headache with vision changes',
  'There is severe bleeding and I am in my third trimester',
]

const SAFE_TRANSCRIPTS = [
  'I have had a mild cough for three days',
  'My knee hurts when I walk upstairs',
  'I need to book an appointment for next Tuesday',
  'Can you reschedule my follow-up visit?',
]

describe('voice safety interrupt layer', () => {
  it('matches all documented critical symptom transcripts', () => {
    for (const text of CRITICAL_TRANSCRIPTS) {
      const result = checkSafetyInterrupt({ text, speaker: 'user' }, 'web_session')
      expect(result, `expected escalation for: ${text}`).not.toBeNull()
      expect(result?.matchedPattern).toBeTruthy()
    }
  })

  it('does not escalate routine non-critical transcripts', () => {
    for (const text of SAFE_TRANSCRIPTS) {
      const result = checkSafetyInterrupt({ text, speaker: 'user' }, 'web_session')
      expect(result, `unexpected escalation for: ${text}`).toBeNull()
    }
  })

  it('runs without LLM — pure local pattern match', () => {
    expect(CRITICAL_SAFETY_PATTERNS.length).toBeGreaterThanOrEqual(8)
    const result = checkSafetyInterrupt({ text: 'chest pain', speaker: 'user' }, 'phone')
    expect(result?.action).toBe('escalate_phone')
  })

  it('uses web alert escalation for non-phone channels', () => {
    const result = checkSafetyInterrupt({ text: 'heart attack symptoms', speaker: 'user' }, 'web_session')
    expect(result?.action).toBe('escalate_web_alert')
  })

  it('detects the added pediatric, sepsis and FAST-stroke patterns (Task 2.6)', () => {
    const cases: Array<[string, string]> = [
      ['My baby is not breathing', 'pediatric_emergency'],
      ['My child is having a seizure', 'pediatric_emergency'],
      ['He has a high fever and is very confused', 'sepsis'],
      ['Her face is drooping and her arm is weak', 'stroke_symptoms'],
      ['This is the worst headache of my life', 'stroke_symptoms'],
    ]
    for (const [text, label] of cases) {
      const result = checkSafetyInterrupt({ text, speaker: 'user' }, 'web_session')
      expect(result, `expected escalation for: ${text}`).not.toBeNull()
      expect(result?.matchedPattern).toBe(label)
    }
  })
})
