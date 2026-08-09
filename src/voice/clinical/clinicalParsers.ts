// Deterministic parsers for vitals and lab results spoken/typed into free text.
// No randomness, no clock access — pure text -> structured output.

export interface ParsedVitals {
  bpSystolic?: number
  bpDiastolic?: number
  heartRate?: number
  respiratoryRate?: number
  temperatureCelsius?: number
  spo2?: number
  weightKg?: number
  heightCm?: number
  map?: number
  pulsePressure?: number
  bmi?: number
  criticalFlags: string[]
}

function firstNumber(match: RegExpMatchArray | null): number | undefined {
  if (!match) return undefined
  const n = parseFloat(match[1])
  return Number.isFinite(n) ? n : undefined
}

export function parseVitals(text: string): ParsedVitals {
  const t = text.toLowerCase()
  const result: ParsedVitals = { criticalFlags: [] }

  // Blood pressure: "bp 150 over 95", "bp 150/95".
  const bp = t.match(/\bb\.?p\.?\s*(?:of\s*)?(\d{2,3})\s*(?:over|\/|-)\s*(\d{2,3})/)
  if (bp) {
    const sys = parseFloat(bp[1])
    const dia = parseFloat(bp[2])
    if (Number.isFinite(sys)) result.bpSystolic = sys
    if (Number.isFinite(dia)) result.bpDiastolic = dia
  }

  // Heart rate / pulse.
  result.heartRate = firstNumber(t.match(/\b(?:pulse|heart\s*rate|hr)\s*(?:of\s*)?(\d{2,3})/))

  // Respiratory rate.
  result.respiratoryRate = firstNumber(
    t.match(/\b(?:resp(?:iratory)?\s*rate|rr)\s*(?:of\s*)?(\d{1,2})/),
  )

  // Temperature (Celsius).
  result.temperatureCelsius = firstNumber(
    t.match(/\b(?:temp(?:erature)?)\s*(?:of\s*)?(\d{2,3}(?:\.\d+)?)/),
  )

  // SpO2 — "spo2 94%", "spo2 94", "oxygen saturation 94".
  result.spo2 = firstNumber(
    t.match(/\b(?:spo2|sp02|o2\s*sat|oxygen\s*saturation|sats?)\s*(?:of\s*)?(\d{2,3})\s*%?/),
  )

  // Weight (kg).
  result.weightKg = firstNumber(t.match(/\b(?:weight|wt)\s*(?:of\s*)?(\d{1,3}(?:\.\d+)?)/))

  // Height (cm).
  result.heightCm = firstNumber(t.match(/\b(?:height|ht)\s*(?:of\s*)?(\d{2,3}(?:\.\d+)?)/))

  // Derived values.
  if (result.bpSystolic !== undefined && result.bpDiastolic !== undefined) {
    const sys = result.bpSystolic
    const dia = result.bpDiastolic
    result.pulsePressure = sys - dia
    result.map = Math.round((dia + (sys - dia) / 3) * 10) / 10
  }
  if (result.weightKg !== undefined && result.heightCm !== undefined && result.heightCm > 0) {
    const m = result.heightCm / 100
    result.bmi = Math.round((result.weightKg / (m * m)) * 10) / 10
  }

  // Critical flags.
  if (result.spo2 !== undefined && result.spo2 < 90) {
    result.criticalFlags.push(`CRITICAL: hypoxia SpO2 ${result.spo2}%`)
  }
  if (result.heartRate !== undefined) {
    if (result.heartRate > 130) result.criticalFlags.push(`CRITICAL: tachycardia HR ${result.heartRate}`)
    else if (result.heartRate < 40) result.criticalFlags.push(`CRITICAL: bradycardia HR ${result.heartRate}`)
  }
  if (result.bpSystolic !== undefined) {
    if (result.bpSystolic > 180) result.criticalFlags.push(`CRITICAL: severe hypertension SBP ${result.bpSystolic}`)
    else if (result.bpSystolic < 90) result.criticalFlags.push(`CRITICAL: hypotension SBP ${result.bpSystolic}`)
  }
  if (result.temperatureCelsius !== undefined) {
    if (result.temperatureCelsius > 40) result.criticalFlags.push(`CRITICAL: hyperpyrexia temp ${result.temperatureCelsius}C`)
    else if (result.temperatureCelsius < 35) result.criticalFlags.push(`CRITICAL: hypothermia temp ${result.temperatureCelsius}C`)
  }

  return result
}

export interface ParsedLab {
  name: string
  value: number
  unit?: string
  status: 'normal' | 'low' | 'high' | 'critical'
}

interface LabReference {
  // Canonical display name.
  canonical: string
  unit?: string
  // Classifier returning a status given the numeric value.
  classify: (value: number) => ParsedLab['status']
  // Aliases (all lowercase, whole-word) that map to this reference.
  aliases: string[]
}

// Small, deliberately-limited reference map. Thresholds are illustrative and
// use common adult conventional units; they are NOT a substitute for a lab's
// own reference ranges.
const LAB_REFERENCES: LabReference[] = [
  {
    // Troponin (ng/mL): normal < 0.04; high otherwise; critical if > 0.5.
    canonical: 'Troponin',
    unit: 'ng/mL',
    aliases: ['troponin', 'trop', 'troponini', 'troponint'],
    classify: (v) => (v > 0.5 ? 'critical' : v >= 0.04 ? 'high' : 'normal'),
  },
  {
    // Haemoglobin (g/dL): low < 12.
    canonical: 'Haemoglobin',
    unit: 'g/dL',
    aliases: ['haemoglobin', 'hemoglobin', 'hb', 'hgb'],
    classify: (v) => (v < 12 ? 'low' : 'normal'),
  },
  {
    // Platelets: critical if < 20 (accepts either 20 x10^9/L or absolute 20000).
    canonical: 'Platelets',
    unit: 'x10^9/L',
    aliases: ['platelets', 'platelet', 'plt', 'plts'],
    classify: (v) => (v < 20 || v < 20000 ? 'critical' : 'normal'),
  },
  {
    // Potassium (mmol/L): critical if > 6.5 or < 2.5.
    canonical: 'Potassium',
    unit: 'mmol/L',
    aliases: ['potassium', 'k'],
    classify: (v) => (v > 6.5 || v < 2.5 ? 'critical' : 'normal'),
  },
  {
    // Glucose (mg/dL): critical if < 50 or > 500.
    canonical: 'Glucose',
    unit: 'mg/dL',
    aliases: ['glucose', 'sugar', 'rbs', 'fbs', 'bsl'],
    classify: (v) => (v < 50 || v > 500 ? 'critical' : 'normal'),
  },
  {
    // Creatinine (mg/dL): high > 1.3.
    canonical: 'Creatinine',
    unit: 'mg/dL',
    aliases: ['creatinine', 'creat', 'cr'],
    classify: (v) => (v > 1.3 ? 'high' : 'normal'),
  },
  {
    // WBC (x10^9/L): low < 4, high > 11.
    canonical: 'WBC',
    unit: 'x10^9/L',
    aliases: ['wbc', 'tlc', 'leucocytes', 'leukocytes'],
    classify: (v) => (v > 11 ? 'high' : v < 4 ? 'low' : 'normal'),
  },
  {
    // CRP (mg/L): high > 10.
    canonical: 'CRP',
    unit: 'mg/L',
    aliases: ['crp'],
    classify: (v) => (v > 10 ? 'high' : 'normal'),
  },
  {
    // ALT (U/L): high > 40.
    canonical: 'ALT',
    unit: 'U/L',
    aliases: ['alt', 'sgpt'],
    classify: (v) => (v > 40 ? 'high' : 'normal'),
  },
  {
    // AST (U/L): high > 40.
    canonical: 'AST',
    unit: 'U/L',
    aliases: ['ast', 'sgot'],
    classify: (v) => (v > 40 ? 'high' : 'normal'),
  },
]

// Build an alias -> reference lookup for fast matching.
const ALIAS_TO_REF = new Map<string, LabReference>()
for (const ref of LAB_REFERENCES) {
  for (const alias of ref.aliases) {
    ALIAS_TO_REF.set(alias, ref)
  }
}

// Words that frequently precede numbers in clinical prose but are not labs.
const NON_LAB_TOKENS = new Set([
  'of',
  'is',
  'at',
  'age',
  'aged',
  'over',
  'under',
  'year',
  'years',
  'yr',
  'yrs',
  'day',
  'days',
  'hour',
  'hours',
  'week',
  'weeks',
  'and',
  'the',
  'a',
  'an',
  'bp',
  'pulse',
  'temp',
  'temperature',
  'spo2',
  'rr',
  'hr',
  'weight',
  'height',
])

export function parseLabResults(text: string): ParsedLab[] {
  const results: ParsedLab[] = []
  const lower = text.toLowerCase()

  // Match "<word> <number><optional unit>" pairs across the text.
  const pattern = /([a-z][a-z0-9]*)\s*(?:of|is|=|:)?\s*(\d+(?:\.\d+)?)\s*([a-z/%\^0-9]*)/g
  let m: RegExpExecArray | null
  while ((m = pattern.exec(lower)) !== null) {
    const nameToken = m[1]
    const value = parseFloat(m[2])
    if (!Number.isFinite(value)) continue

    const ref = ALIAS_TO_REF.get(nameToken)
    if (ref) {
      results.push({
        name: ref.canonical,
        value,
        unit: ref.unit,
        status: ref.classify(value),
      })
    } else if (nameToken.length >= 2 && !NON_LAB_TOKENS.has(nameToken)) {
      // Unknown lab — record as normal with its raw token name.
      results.push({
        name: nameToken,
        value,
        status: 'normal',
      })
    }
  }

  return results
}
