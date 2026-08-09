// Deterministic keyword-based routing of a free-text symptom description to a
// medical specialty, with emergency-sign detection. No clock/random access.

export type Urgency = 'emergency' | 'urgent' | 'routine'

export interface SpecialtyRoute {
  specialty: string
  urgency: Urgency
  reason: string
  emergencyRedirect: boolean
}

// Emergency red-flag detectors. Each is a predicate over the lowercased text.
const EMERGENCY_SIGNS: Array<{ label: string; test: (t: string) => boolean }> = [
  {
    label: 'chest pain with breathing difficulty',
    test: (t) =>
      /chest\s*pain/.test(t) &&
      /(breath|breathing|breathless|short\s*of\s*breath|difficulty\s*breathing|sob)/.test(t),
  },
  { label: 'inability to breathe', test: (t) => /can'?t\s*breathe|cannot\s*breathe|not\s*breathing|choking/.test(t) },
  { label: 'severe bleeding', test: (t) => /severe\s*bleeding|heavy\s*bleeding|haemorrhage|hemorrhage|bleeding\s*heavily/.test(t) },
  { label: 'unconsciousness', test: (t) => /unconscious|unresponsive|passed\s*out|fainted\s*and|collapsed/.test(t) },
  { label: 'seizure', test: (t) => /seizure|convulsion|fitting|epileptic\s*fit/.test(t) },
  { label: 'stroke / FAST signs', test: (t) => /stroke|facial\s*droop|face\s*droop|slurred\s*speech|fast\s*signs|one\s*side.*weak|weakness\s*on\s*one\s*side/.test(t) },
]

// Ordered specialty rules — first match wins. Order matters where terms overlap.
const SPECIALTY_RULES: Array<{
  specialty: string
  test: (t: string) => boolean
  urgent?: (t: string) => boolean
  reason: string
}> = [
  {
    specialty: 'Cardiology',
    test: (t) => /chest\s*pain|palpitation|palpitations|heart\s*racing/.test(t),
    urgent: (t) => /chest\s*pain/.test(t) && /(acute|sudden|severe|crushing|radiat)/.test(t),
    reason: 'Cardiac symptoms',
  },
  {
    specialty: 'Neurology',
    test: (t) => /headache|migraine|neurological|numbness|tingling|dizziness/.test(t) || (/headache/.test(t) && /vision|blurred|blurry/.test(t)),
    reason: 'Neurological symptoms',
  },
  {
    specialty: 'Obstetrics & Gynecology',
    test: (t) => /pregnan|gynae|gynec|menstru|period|vaginal|obstetric/.test(t),
    reason: 'Obstetric/gynaecological concern',
  },
  {
    specialty: 'Pediatrics',
    test: (t) => /\bchild\b|\bkid\b|\bbaby\b|infant|toddler|paediatric|pediatric/.test(t),
    reason: 'Paediatric patient',
  },
  {
    specialty: 'Rheumatology',
    test: (t) => /joint\s*pain|joint\s*swelling|arthritis|swollen\s*joint|stiff\s*joint/.test(t),
    reason: 'Musculoskeletal/joint symptoms',
  },
  {
    specialty: 'Dermatology',
    test: (t) => /\bskin\b|rash|itch|itching|eczema|acne|mole|lesion/.test(t),
    reason: 'Skin symptoms',
  },
  {
    specialty: 'Ophthalmology',
    test: (t) => /\beye\b|\beyes\b|vision|blurred\s*vision|red\s*eye|eye\s*pain/.test(t),
    reason: 'Ocular symptoms',
  },
  {
    specialty: 'ENT',
    test: (t) => /\bear\b|\bnose\b|\bthroat\b|sore\s*throat|sinus|hearing/.test(t),
    reason: 'Ear/nose/throat symptoms',
  },
  {
    specialty: 'Urology',
    test: (t) => /urinary|urine|dysuria|burning\s*urination|bladder|kidney\s*stone/.test(t),
    reason: 'Urinary symptoms',
  },
  {
    specialty: 'Psychiatry',
    test: (t) => /mental\s*health|depress|anxiety|anxious|suicidal|panic\s*attack|stress/.test(t),
    reason: 'Mental health concern',
  },
  {
    specialty: 'Dental',
    test: (t) => /\btooth\b|\bteeth\b|dental|toothache|gum|cavity/.test(t),
    reason: 'Dental symptoms',
  },
  {
    specialty: 'Internal Medicine',
    test: (t) => /fever|general\s*illness|body\s*ache|weakness|fatigue|malaise|cough|cold/.test(t),
    reason: 'General medical symptoms',
  },
]

export function routeSymptomToSpecialty(symptomText: string): SpecialtyRoute {
  const t = symptomText.toLowerCase()

  // Emergency signs take absolute priority.
  const emergency = EMERGENCY_SIGNS.find((sign) => sign.test(t))
  if (emergency) {
    return {
      specialty: 'Emergency Medicine',
      urgency: 'emergency',
      reason: `Emergency signs detected (${emergency.label}). Advise the patient to call 108 immediately or go to the nearest emergency department.`,
      emergencyRedirect: true,
    }
  }

  for (const rule of SPECIALTY_RULES) {
    if (rule.test(t)) {
      const isUrgent = rule.urgent ? rule.urgent(t) : false
      return {
        specialty: rule.specialty,
        urgency: isUrgent ? 'urgent' : 'routine',
        reason: rule.reason,
        emergencyRedirect: false,
      }
    }
  }

  return {
    specialty: 'Internal Medicine',
    urgency: 'routine',
    reason: 'No specific specialty keyword matched; defaulting to general medical review.',
    emergencyRedirect: false,
  }
}
