// Pure, deterministic clinical risk scores.
// No Date.now / Math.random — every function is a pure mapping from input to result.

export interface ClinicalScoreResult {
  scoreType: string
  scoreValue: number
  interpretation: string
  components: Record<string, number | string | boolean>
}

export type ClinicalScoreType = 'TIMI' | 'CURB-65' | 'Wells' | 'GCS' | 'SOFA' | 'Child-Pugh' | 'PSI'

// ---------------------------------------------------------------------------
// Small coercion helpers for the loose `computeClinicalScore` entry point.
// ---------------------------------------------------------------------------

function toBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase()
    return v === 'true' || v === 'yes' || v === '1' || v === 'y'
  }
  return false
}

function toNum(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const n = Number(value.trim())
    if (Number.isFinite(n)) return n
  }
  return fallback
}

function toStr<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase()
    const match = allowed.find((a) => a.toLowerCase() === v)
    if (match) return match
  }
  return fallback
}

function clampInt(value: number, min: number, max: number): number {
  const rounded = Math.round(value)
  if (rounded < min) return min
  if (rounded > max) return max
  return rounded
}

// ---------------------------------------------------------------------------
// TIMI (UA/NSTEMI) — sum of 7 boolean risk factors, 0–7.
// ---------------------------------------------------------------------------

export function timiScore(input: {
  age65?: boolean
  threeCadRiskFactors?: boolean
  knownCad50?: boolean
  aspirinUse7d?: boolean
  severeAngina?: boolean
  stDeviation?: boolean
  positiveMarker?: boolean
}): ClinicalScoreResult {
  const components = {
    age65: input.age65 ?? false,
    threeCadRiskFactors: input.threeCadRiskFactors ?? false,
    knownCad50: input.knownCad50 ?? false,
    aspirinUse7d: input.aspirinUse7d ?? false,
    severeAngina: input.severeAngina ?? false,
    stDeviation: input.stDeviation ?? false,
    positiveMarker: input.positiveMarker ?? false,
  }
  const score = Object.values(components).reduce<number>((sum, v) => sum + (v ? 1 : 0), 0)

  let band: string
  if (score <= 1) band = 'Low risk, ~5% 14-day risk'
  else if (score === 2) band = 'Low-intermediate risk, ~8% 14-day risk'
  else if (score === 3) band = 'Intermediate risk, ~13% 14-day risk'
  else if (score === 4) band = 'High risk, ~20% 14-day risk'
  else if (score === 5) band = 'High risk, ~26% 14-day risk'
  else band = 'Very high risk, ~41% 14-day risk'

  return {
    scoreType: 'TIMI',
    scoreValue: score,
    interpretation: `TIMI ${score} — ${band} of death/MI/urgent revascularisation. Missing factors treated as absent.`,
    components,
  }
}

// ---------------------------------------------------------------------------
// CURB-65 — pneumonia severity, 0–5.
// ---------------------------------------------------------------------------

export function curb65(input: {
  confusion?: boolean
  urea7?: boolean
  respRate30?: boolean
  lowBP?: boolean
  age65?: boolean
}): ClinicalScoreResult {
  const components = {
    confusion: input.confusion ?? false,
    urea7: input.urea7 ?? false,
    respRate30: input.respRate30 ?? false,
    lowBP: input.lowBP ?? false,
    age65: input.age65 ?? false,
  }
  const score = Object.values(components).reduce<number>((sum, v) => sum + (v ? 1 : 0), 0)

  let band: string
  if (score <= 1) band = 'Low severity — consider outpatient management'
  else if (score === 2) band = 'Moderate severity — consider hospital admission'
  else band = 'Severe — consider ICU assessment'

  return {
    scoreType: 'CURB-65',
    scoreValue: score,
    interpretation: `CURB-65 ${score} — ${band}. Missing criteria treated as absent.`,
    components,
  }
}

// ---------------------------------------------------------------------------
// Wells score for PE — weighted, may be fractional.
// ---------------------------------------------------------------------------

export function wellsScore(input: {
  dvtSigns?: boolean
  peLikely?: boolean
  hr100?: boolean
  immobilization?: boolean
  priorDvtPe?: boolean
  hemoptysis?: boolean
  malignancy?: boolean
}): ClinicalScoreResult {
  const weights = {
    dvtSigns: 3,
    peLikely: 3,
    hr100: 1.5,
    immobilization: 1.5,
    priorDvtPe: 1.5,
    hemoptysis: 1,
    malignancy: 1,
  } as const

  const flags = {
    dvtSigns: input.dvtSigns ?? false,
    peLikely: input.peLikely ?? false,
    hr100: input.hr100 ?? false,
    immobilization: input.immobilization ?? false,
    priorDvtPe: input.priorDvtPe ?? false,
    hemoptysis: input.hemoptysis ?? false,
    malignancy: input.malignancy ?? false,
  }

  let score = 0
  const components: Record<string, number | string | boolean> = {}
  for (const key of Object.keys(weights) as Array<keyof typeof weights>) {
    const active = flags[key]
    components[key] = active
    if (active) score += weights[key]
  }

  let band: string
  if (score < 2) band = 'Low clinical probability of PE'
  else if (score <= 6) band = 'Moderate clinical probability of PE'
  else band = 'High clinical probability of PE'

  return {
    scoreType: 'Wells',
    scoreValue: score,
    interpretation: `Wells ${score} — ${band}. Missing criteria treated as absent.`,
    components,
  }
}

// ---------------------------------------------------------------------------
// Glasgow Coma Scale — total 3–15. Missing components default to their max
// (i.e. best/normal response) so a blank patient is not penalised.
// ---------------------------------------------------------------------------

export function glasgowComaScale(input: {
  eye?: number
  verbal?: number
  motor?: number
}): ClinicalScoreResult {
  const eye = clampInt(input.eye ?? 4, 1, 4)
  const verbal = clampInt(input.verbal ?? 5, 1, 5)
  const motor = clampInt(input.motor ?? 6, 1, 6)
  const total = eye + verbal + motor

  let band: string
  if (total <= 8) band = 'Severe brain injury'
  else if (total <= 12) band = 'Moderate brain injury'
  else band = 'Mild brain injury'

  return {
    scoreType: 'GCS',
    scoreValue: total,
    interpretation: `GCS ${total} (E${eye} V${verbal} M${motor}) — ${band}. Missing components assumed best/normal.`,
    components: { eye, verbal, motor },
  }
}

// ---------------------------------------------------------------------------
// SOFA — six organ systems, each 0–4, total 0–24.
// ---------------------------------------------------------------------------

export function sofaScore(input: {
  respiratory?: number
  coagulation?: number
  liver?: number
  cardiovascular?: number
  cns?: number
  renal?: number
}): ClinicalScoreResult {
  const respiratory = clampInt(input.respiratory ?? 0, 0, 4)
  const coagulation = clampInt(input.coagulation ?? 0, 0, 4)
  const liver = clampInt(input.liver ?? 0, 0, 4)
  const cardiovascular = clampInt(input.cardiovascular ?? 0, 0, 4)
  const cns = clampInt(input.cns ?? 0, 0, 4)
  const renal = clampInt(input.renal ?? 0, 0, 4)
  const total = respiratory + coagulation + liver + cardiovascular + cns + renal

  let band: string
  if (total >= 12) band = 'High mortality risk — profound multi-organ dysfunction'
  else if (total >= 2) band = 'Organ dysfunction present, consistent with sepsis'
  else band = 'No significant organ dysfunction'

  return {
    scoreType: 'SOFA',
    scoreValue: total,
    interpretation: `SOFA ${total} — ${band}. Missing systems scored 0.`,
    components: { respiratory, coagulation, liver, cardiovascular, cns, renal },
  }
}

// ---------------------------------------------------------------------------
// Child-Pugh — liver disease severity, total 5–15, Class A/B/C.
// ---------------------------------------------------------------------------

export function childPugh(input: {
  bilirubin?: number
  albumin?: number
  inr?: number
  ascites?: 'none' | 'mild' | 'moderate'
  encephalopathy?: 'none' | 'grade1-2' | 'grade3-4'
}): ClinicalScoreResult {
  const bilirubin = input.bilirubin ?? 0
  const albumin = input.albumin ?? 4.0
  const inr = input.inr ?? 1.0
  const ascites = input.ascites ?? 'none'
  const encephalopathy = input.encephalopathy ?? 'none'

  // Bilirubin (mg/dL): <2 = 1, 2–3 = 2, >3 = 3
  const bilirubinPts = bilirubin < 2 ? 1 : bilirubin <= 3 ? 2 : 3
  // Albumin (g/dL): >3.5 = 1, 2.8–3.5 = 2, <2.8 = 3
  const albuminPts = albumin > 3.5 ? 1 : albumin >= 2.8 ? 2 : 3
  // INR: <1.7 = 1, 1.7–2.3 = 2, >2.3 = 3
  const inrPts = inr < 1.7 ? 1 : inr <= 2.3 ? 2 : 3
  // Ascites: none = 1, mild = 2, moderate = 3
  const ascitesPts = ascites === 'none' ? 1 : ascites === 'mild' ? 2 : 3
  // Encephalopathy: none = 1, grade1-2 = 2, grade3-4 = 3
  const encephalopathyPts = encephalopathy === 'none' ? 1 : encephalopathy === 'grade1-2' ? 2 : 3

  const total = bilirubinPts + albuminPts + inrPts + ascitesPts + encephalopathyPts

  let cls: string
  let outlook: string
  if (total <= 6) {
    cls = 'Class A'
    outlook = 'well-compensated disease'
  } else if (total <= 9) {
    cls = 'Class B'
    outlook = 'significant functional compromise'
  } else {
    cls = 'Class C'
    outlook = 'decompensated disease'
  }

  return {
    scoreType: 'Child-Pugh',
    scoreValue: total,
    interpretation: `Child-Pugh ${total} — ${cls}, ${outlook}. Missing values assumed normal.`,
    components: {
      bilirubinPts,
      albuminPts,
      inrPts,
      ascitesPts,
      encephalopathyPts,
      class: cls,
    },
  }
}

// ---------------------------------------------------------------------------
// PSI / PORT — approximation. Age contributes its own value in points and
// each listed comorbidity adds roughly +10. Class banding is a reasonable
// approximation, not the full 20-variable PSI.
// ---------------------------------------------------------------------------

export function psiScore(input: {
  age?: number
  nursingHome?: boolean
  neoplasticDisease?: boolean
  liverDisease?: boolean
  chf?: boolean
  cerebrovascular?: boolean
  renalDisease?: boolean
}): ClinicalScoreResult {
  const age = Math.max(0, Math.round(input.age ?? 0))
  const comorbidities = {
    nursingHome: input.nursingHome ?? false,
    neoplasticDisease: input.neoplasticDisease ?? false,
    liverDisease: input.liverDisease ?? false,
    chf: input.chf ?? false,
    cerebrovascular: input.cerebrovascular ?? false,
    renalDisease: input.renalDisease ?? false,
  }

  let score = age
  for (const active of Object.values(comorbidities)) {
    if (active) score += 10
  }

  // Approximate PSI class bands.
  let cls: string
  let risk: string
  if (score <= 50) {
    cls = 'Class I-II'
    risk = 'low mortality risk — outpatient management usually appropriate'
  } else if (score <= 70) {
    cls = 'Class III'
    risk = 'low-moderate risk — brief observation may be considered'
  } else if (score <= 90) {
    cls = 'Class IV'
    risk = 'moderate risk — inpatient admission usually warranted'
  } else {
    cls = 'Class V'
    risk = 'high mortality risk — consider intensive management'
  }

  return {
    scoreType: 'PSI',
    scoreValue: score,
    interpretation: `PSI ${score} — ${cls}, ${risk}. Approximation: age in points plus ~10 per comorbidity.`,
    components: { age, ...comorbidities, class: cls },
  }
}

// ---------------------------------------------------------------------------
// Dispatcher over a loose `data` object.
// ---------------------------------------------------------------------------

export function computeClinicalScore(
  scoreType: ClinicalScoreType,
  data: Record<string, unknown>,
): ClinicalScoreResult {
  switch (scoreType) {
    case 'TIMI':
      return timiScore({
        age65: toBool(data.age65),
        threeCadRiskFactors: toBool(data.threeCadRiskFactors),
        knownCad50: toBool(data.knownCad50),
        aspirinUse7d: toBool(data.aspirinUse7d),
        severeAngina: toBool(data.severeAngina),
        stDeviation: toBool(data.stDeviation),
        positiveMarker: toBool(data.positiveMarker),
      })
    case 'CURB-65':
      return curb65({
        confusion: toBool(data.confusion),
        urea7: toBool(data.urea7),
        respRate30: toBool(data.respRate30),
        lowBP: toBool(data.lowBP),
        age65: toBool(data.age65),
      })
    case 'Wells':
      return wellsScore({
        dvtSigns: toBool(data.dvtSigns),
        peLikely: toBool(data.peLikely),
        hr100: toBool(data.hr100),
        immobilization: toBool(data.immobilization),
        priorDvtPe: toBool(data.priorDvtPe),
        hemoptysis: toBool(data.hemoptysis),
        malignancy: toBool(data.malignancy),
      })
    case 'GCS':
      return glasgowComaScale({
        eye: toNum(data.eye, 4),
        verbal: toNum(data.verbal, 5),
        motor: toNum(data.motor, 6),
      })
    case 'SOFA':
      return sofaScore({
        respiratory: toNum(data.respiratory),
        coagulation: toNum(data.coagulation),
        liver: toNum(data.liver),
        cardiovascular: toNum(data.cardiovascular),
        cns: toNum(data.cns),
        renal: toNum(data.renal),
      })
    case 'Child-Pugh':
      return childPugh({
        bilirubin: toNum(data.bilirubin),
        albumin: toNum(data.albumin, 4.0),
        inr: toNum(data.inr, 1.0),
        ascites: toStr(data.ascites, ['none', 'mild', 'moderate'] as const, 'none'),
        encephalopathy: toStr(
          data.encephalopathy,
          ['none', 'grade1-2', 'grade3-4'] as const,
          'none',
        ),
      })
    case 'PSI':
      return psiScore({
        age: toNum(data.age),
        nursingHome: toBool(data.nursingHome),
        neoplasticDisease: toBool(data.neoplasticDisease),
        liverDisease: toBool(data.liverDisease),
        chf: toBool(data.chf),
        cerebrovascular: toBool(data.cerebrovascular),
        renalDisease: toBool(data.renalDisease),
      })
    default: {
      // Exhaustiveness guard.
      const _exhaustive: never = scoreType
      throw new Error(`Unsupported clinical score type: ${String(_exhaustive)}`)
    }
  }
}
