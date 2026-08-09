// Deterministic drug-mention normalization for voice transcripts.
// Expands common Indian/clinical abbreviations, Title-cases names, keeps dose
// tokens intact, and flags anything that looks garbled or out of range.

export const DRUG_FORM_ABBREVIATIONS: Record<string, string> = {
  tab: 'Tablet',
  tabs: 'Tablet',
  cap: 'Capsule',
  caps: 'Capsule',
  inj: 'Injection',
  syp: 'Syrup',
  syr: 'Syrup',
  susp: 'Suspension',
  oint: 'Ointment',
  drops: 'Drops',
  patch: 'Transdermal Patch',
}

export const FREQUENCY_ABBREVIATIONS: Record<string, string> = {
  bd: 'twice daily',
  bid: 'twice daily',
  tds: 'three times daily',
  tid: 'three times daily',
  od: 'once daily',
  qd: 'once daily',
  qid: 'four times daily',
  hs: 'at bedtime',
  ac: 'before meals',
  pc: 'after meals',
  sos: 'as needed',
  prn: 'as needed',
  stat: 'immediately',
}

export const ROUTE_ABBREVIATIONS: Record<string, string> = {
  iv: 'intravenous',
  im: 'intramuscular',
  sc: 'subcutaneous',
  po: 'by mouth',
  sl: 'sublingual',
  top: 'topical',
  inh: 'inhaled',
}

// Common short drug-name shorthands that are otherwise flagged as garbled.
const KNOWN_DRUG_SHORTHAND: Record<string, string> = {
  para: 'Paracetamol',
  pcm: 'Paracetamol',
  amox: 'Amoxicillin',
  azithro: 'Azithromycin',
  metro: 'Metronidazole',
  pan: 'Pantoprazole',
  dolo: 'Dolo',
}

const DOSE_TOKEN = /^\d+(?:\.\d+)?(mg|mcg|g|ml|units?|iu|%)$/i
// A dose written as a bare number followed by a separate unit is also common.
const NUMERIC_ONLY = /^\d+(?:\.\d+)?$/
const DOSE_UNITS = new Set(['mg', 'mcg', 'g', 'ml', 'units', 'unit', 'iu', '%'])

function titleCase(word: string): string {
  if (word.length === 0) return word
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
}

// A token is "recognisable" as a drug name if it is mostly alphabetic and of
// plausible length. Anything with digits mixed into letters, or extremely
// short/long, is treated as garbled and flagged.
function looksLikeGarbledName(token: string): boolean {
  const letters = token.replace(/[^a-z]/gi, '')
  const nonLetters = token.replace(/[a-z]/gi, '')
  if (letters.length < 3) return true
  if (nonLetters.length > 0) return true
  // Long runs with no vowels are usually mis-transcriptions.
  if (!/[aeiou]/i.test(token)) return true
  return false
}

export function normalizeDrugMention(raw: string): { normalized: string; flags: string[] } {
  const flags: string[] = []
  const tokens = raw.trim().split(/\s+/).filter((t) => t.length > 0)
  const out: string[] = []

  let pendingDoseAmount: number | null = null

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    const lower = token.toLowerCase()

    // Dose token like "500mg" — keep as-is, check magnitude.
    if (DOSE_TOKEN.test(token)) {
      const amount = parseFloat(token)
      const unit = token.replace(/[\d.]/g, '').toLowerCase()
      if (unit === 'mg' && amount > 4000) {
        flags.push(`[CHECK DOSE: ${token}]`)
      }
      out.push(token)
      continue
    }

    // Form abbreviation.
    if (Object.prototype.hasOwnProperty.call(DRUG_FORM_ABBREVIATIONS, lower)) {
      out.push(DRUG_FORM_ABBREVIATIONS[lower])
      continue
    }
    // Frequency abbreviation.
    if (Object.prototype.hasOwnProperty.call(FREQUENCY_ABBREVIATIONS, lower)) {
      out.push(FREQUENCY_ABBREVIATIONS[lower])
      continue
    }
    // Route abbreviation.
    if (Object.prototype.hasOwnProperty.call(ROUTE_ABBREVIATIONS, lower)) {
      out.push(ROUTE_ABBREVIATIONS[lower])
      continue
    }

    // Bare numeric — could be a dose amount whose unit follows.
    if (NUMERIC_ONLY.test(token)) {
      pendingDoseAmount = parseFloat(token)
      out.push(token)
      continue
    }

    // A standalone unit following a bare number.
    if (pendingDoseAmount !== null && DOSE_UNITS.has(lower)) {
      if (lower === 'mg' && pendingDoseAmount > 4000) {
        flags.push(`[CHECK DOSE: ${pendingDoseAmount}${lower}]`)
      }
      out.push(lower)
      pendingDoseAmount = null
      continue
    }
    pendingDoseAmount = null

    // Known drug shorthand.
    if (Object.prototype.hasOwnProperty.call(KNOWN_DRUG_SHORTHAND, lower)) {
      out.push(KNOWN_DRUG_SHORTHAND[lower])
      continue
    }

    // Otherwise treat as a drug-name word.
    if (looksLikeGarbledName(token)) {
      flags.push(`[VERIFY: ${token}]`)
      out.push(token)
    } else {
      out.push(titleCase(token))
    }
  }

  return { normalized: out.join(' '), flags }
}
