/**
 * Canonical lab-result normalisation for the agent pipeline.
 *
 * Raw lab data reaches the backend from two divergent sources that never agree on
 * shape: the new-case wizard (lab-panel-form.tsx emits { testName, value: string,
 * refLow, refHigh } with blank values allowed) and the OCR path. caseService stores
 * whatever it is handed verbatim, so at runtime `case.labResults` contains key drift
 * (name / testName / parameter / key), stringified numbers, blank rows and sometimes
 * panel nesting. normalizeLabs() absorbs all of that into one shape and never throws,
 * so no downstream agent has to guess or defensively probe for keys.
 */

export type LabFlag = 'high' | 'low' | 'normal' | 'critical' | 'unknown'

export interface NormalizedLab {
  panel: string
  name: string
  value: number
  unit: string
  refLow?: number
  refHigh?: number
  flag: LabFlag
}

const VALID_FLAGS: ReadonlySet<string> = new Set<LabFlag>([
  'high',
  'low',
  'normal',
  'critical',
  'unknown',
])

const NAME_KEYS = ['name', 'testName', 'parameter', 'test', 'key', 'label']
const VALUE_KEYS = ['value', 'result', 'reading']
const REF_LOW_KEYS = ['refLow', 'referenceMin', 'refMin', 'low', 'min']
const REF_HIGH_KEYS = ['refHigh', 'referenceMax', 'refMax', 'high', 'max']
const UNIT_KEYS = ['unit', 'units']
const PANEL_KEYS = ['panel', 'panelName', 'title']
const CHILD_KEYS = ['results', 'tests', 'parameters', 'items', 'rows']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed === '') return undefined
    const n = Number(trimmed)
    return Number.isFinite(n) ? n : undefined
  }
  return undefined
}

function toStr(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : ''
}

function firstString(row: Record<string, unknown>, keys: readonly string[]): string {
  for (const k of keys) {
    const s = toStr(row[k])
    if (s) return s
  }
  return ''
}

function firstNumber(row: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (const k of keys) {
    const n = toNumber(row[k])
    if (n !== undefined) return n
  }
  return undefined
}

function deriveFlag(
  value: number,
  refLow: number | undefined,
  refHigh: number | undefined,
  provided: unknown
): LabFlag {
  const raw = toStr(provided).toLowerCase()
  if (VALID_FLAGS.has(raw)) return raw as LabFlag
  if (refHigh !== undefined && value > refHigh) return 'high'
  if (refLow !== undefined && value < refLow) return 'low'
  if (refLow !== undefined || refHigh !== undefined) return 'normal'
  return 'unknown'
}

// A "panel container" nests its child rows under a results/tests/parameters array.
function panelChildren(row: Record<string, unknown>): { panel: string; rows: unknown[] } | null {
  for (const k of CHILD_KEYS) {
    const children = row[k]
    if (Array.isArray(children)) {
      return { panel: firstString(row, [...PANEL_KEYS, 'name']), rows: children }
    }
  }
  return null
}

function normalizeRow(raw: unknown, panel: string): NormalizedLab | null {
  if (!isRecord(raw)) return null
  const name = firstString(raw, NAME_KEYS)
  if (!name) return null
  const value = firstNumber(raw, VALUE_KEYS)
  if (value === undefined) return null
  const refLow = firstNumber(raw, REF_LOW_KEYS)
  const refHigh = firstNumber(raw, REF_HIGH_KEYS)
  return {
    panel: firstString(raw, PANEL_KEYS) || panel,
    name,
    value,
    unit: firstString(raw, UNIT_KEYS),
    ...(refLow !== undefined ? { refLow } : {}),
    ...(refHigh !== undefined ? { refHigh } : {}),
    flag: deriveFlag(value, refLow, refHigh, raw['flag'] ?? raw['status']),
  }
}

function collect(raw: unknown, panel: string, out: NormalizedLab[]): void {
  if (raw === null || raw === undefined) return
  if (Array.isArray(raw)) {
    for (const item of raw) collect(item, panel, out)
    return
  }
  if (!isRecord(raw)) return
  const nested = panelChildren(raw)
  if (nested) {
    for (const child of nested.rows) collect(child, nested.panel || panel, out)
    return
  }
  const row = normalizeRow(raw, panel)
  if (row) out.push(row)
}

/**
 * Normalise heterogeneous lab input into NormalizedLab[]. Accepts flat rows,
 * panel-nested arrays ([{ panel, results: [...] }]), panel maps ({ CBC: [...] }),
 * key-aliased rows, stringified numbers and blank rows. Rows without a name or
 * without a numeric value are dropped. Never throws — returns [] for unusable input.
 */
export function normalizeLabs(raw: unknown): NormalizedLab[] {
  const out: NormalizedLab[] = []
  try {
    // Panel-map form { CBC: [...], RFT: [...] }: a plain object that is neither a
    // panel container nor a single row, whose values are arrays of rows.
    if (isRecord(raw) && !panelChildren(raw) && !normalizeRow(raw, '')) {
      for (const [panel, val] of Object.entries(raw)) {
        if (Array.isArray(val)) collect(val, panel, out)
      }
      return out
    }
    collect(raw, '', out)
  } catch {
    return out
  }
  return out
}
