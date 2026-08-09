/**
 * Builds the "CURRENT PATIENT CONTEXT" block that is appended to a persona's
 * base system prompt before an Ultravox call is created. This gives the voice
 * agent the full clinical picture up front, so it can brief the doctor without
 * waiting on a tool round-trip. Tools remain available for anything not
 * captured here (deep evidence, re-analysis, etc.).
 *
 * All field names mirror the strict camelCase domain types (src/types/case.ts,
 * src/types/alert.ts, src/types/prescription.ts). The input interfaces below
 * are intentionally narrow — only the fields actually rendered — so callers can
 * pass the real domain objects (structural typing) without tight coupling.
 */

export interface ClinicalContextPatient {
  name?: string
  age?: number
  gender?: string
  language?: string
}

export interface ClinicalContextCase {
  id: string
  chiefComplaint?: string
  triageLevel?: string
  status?: string
  department?: string
}

export interface ClinicalContextDifferential {
  diagnosisName: string
  confidence: number
  icdCode?: string
  supportingEvidence?: Array<{ excerpt?: string }>
  drugWarnings?: Array<{ description?: string; severity?: string }>
}

export interface ClinicalContextEvent {
  eventType: string
  summary?: string
  recordedAt: string
}

export interface ClinicalContextDocument {
  name: string
  type: string
  ocrText?: string
  uploadedAt?: string
}

export interface ClinicalContextAlert {
  type: string
  message: string
  severity: string
}

export interface ClinicalContextMedication {
  name: string
  dosage?: string
  frequency?: string
}

export interface ClinicalContextLab {
  name: string
  value: number | string
  unit?: string
  status?: string
}

export interface ClinicalContext {
  patient: ClinicalContextPatient
  case: ClinicalContextCase
  differential: ClinicalContextDifferential[]
  recentEvents: ClinicalContextEvent[]
  documents: ClinicalContextDocument[]
  activeAlerts: ClinicalContextAlert[]
  medications: ClinicalContextMedication[]
  labResults: ClinicalContextLab[]
}

function formatDateIN(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-IN')
}

export function buildClinicalContext(data: ClinicalContext): string {
  const parts: string[] = []

  // Patient identity
  const p = data.patient
  const ageSex = [p.age != null ? String(p.age) : null, p.gender].filter(Boolean).join(' ')
  parts.push(`PATIENT: ${p.name ?? 'Unknown'}${ageSex ? `, ${ageSex}` : ''}`)
  if (p.language) parts.push(`LANGUAGE: ${p.language}`)
  parts.push(`CASE ID: ${data.case.id}`)
  if (data.case.chiefComplaint) parts.push(`CHIEF COMPLAINT: ${data.case.chiefComplaint}`)
  if (data.case.triageLevel) parts.push(`TRIAGE: ${data.case.triageLevel}`)
  if (data.case.status) parts.push(`STATUS: ${data.case.status}`)
  if (data.case.department) parts.push(`DEPARTMENT: ${data.case.department}`)

  // Active alerts — always first after identity so the agent leads with them
  if (data.activeAlerts.length > 0) {
    parts.push('\nACTIVE ALERTS:')
    data.activeAlerts.forEach((a) => {
      parts.push(`  [!] ${a.type}: ${a.message} [${a.severity}]`)
    })
  }

  // Differential (MACS-Dx pipeline). Confidence is a 0–1 fraction.
  if (data.differential.length > 0) {
    parts.push('\nDIFFERENTIAL DIAGNOSIS (MACS-Dx pipeline):')
    data.differential.slice(0, 5).forEach((d, i) => {
      parts.push(
        `  ${i + 1}. ${d.diagnosisName} — ${Math.round((d.confidence ?? 0) * 100)}% confidence` +
          ` (ICD: ${d.icdCode || 'pending'})`
      )
      const evidence = (d.supportingEvidence ?? [])
        .map((e) => e.excerpt)
        .filter((e): e is string => Boolean(e))
        .slice(0, 3)
      if (evidence.length > 0) {
        parts.push(`     Supporting: ${evidence.join('; ')}`)
      }
      const warning = (d.drugWarnings ?? [])[0]
      if (warning?.description) {
        parts.push(`     [!] Drug: ${warning.description}`)
      }
    })
  }

  // Current medications
  if (data.medications.length > 0) {
    parts.push('\nCURRENT MEDICATIONS:')
    data.medications.forEach((m) => {
      parts.push(`  - ${[m.name, m.dosage, m.frequency].filter(Boolean).join(' ')}`)
    })
  }

  // Lab results
  if (data.labResults.length > 0) {
    parts.push('\nLAB RESULTS:')
    data.labResults.slice(0, 10).forEach((l) => {
      const flag = l.status && l.status !== 'normal' ? ` [${l.status.toUpperCase()}]` : ''
      parts.push(`  ${l.name}: ${l.value}${l.unit ? ` ${l.unit}` : ''}${flag}`)
    })
  }

  // Uploaded documents (OCR text truncated by the caller)
  if (data.documents.length > 0) {
    parts.push('\nUPLOADED DOCUMENTS:')
    data.documents.forEach((d) => {
      parts.push(`  [${(d.type || 'doc').toUpperCase()}] ${d.name}`)
      if (d.ocrText) {
        parts.push(`  Text: "${d.ocrText}..."`)
      }
    })
  }

  // Recent health-record events
  if (data.recentEvents.length > 0) {
    parts.push('\nRECENT EVENTS:')
    data.recentEvents.slice(0, 5).forEach((e) => {
      parts.push(`  [${formatDateIN(e.recordedAt)}] ${e.eventType}: ${e.summary ?? ''}`)
    })
  }

  return parts.join('\n')
}
