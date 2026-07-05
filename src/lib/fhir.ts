export interface FHIRMeta {
  lastUpdated?: string
  profile?: string[]
}

export interface FHIRIdentifier {
  system?: string
  value: string
}

export interface FHIRPatient {
  resourceType: 'Patient'
  id: string
  meta?: FHIRMeta
  identifier?: FHIRIdentifier[]
  name?: Array<{ text?: string; family?: string; given?: string[] }>
  gender?: 'male' | 'female' | 'other' | 'unknown'
  birthDate?: string
  address?: Array<{
    district?: string
    state?: string
    postalCode?: string
    country?: string
  }>
}

export interface FHIRCondition {
  resourceType: 'Condition'
  id: string
  meta?: FHIRMeta
  clinicalStatus?: { coding: Array<{ system: string; code: string }> }
  code: {
    coding: Array<{ system: string; code: string; display?: string }>
    text?: string
  }
  subject: { reference: string }
  recordedDate?: string
}

export interface FHIRObservation {
  resourceType: 'Observation'
  id: string
  status: 'final' | 'preliminary'
  code: { coding: Array<{ system: string; code: string; display?: string }> }
  subject: { reference: string }
  valueQuantity?: { value: number; unit: string }
  effectiveDateTime?: string
}

export interface FHIREncounter {
  resourceType: 'Encounter'
  id: string
  status: 'finished' | 'in-progress' | 'planned'
  class: { system: string; code: string; display?: string }
  subject: { reference: string }
  period?: { start?: string; end?: string }
  reasonCode?: Array<{ text?: string }>
}

export interface FHIRBundleEntry {
  fullUrl?: string
  resource: FHIRPatient | FHIRCondition | FHIRObservation | FHIREncounter
}

export interface FHIRBundle {
  resourceType: 'Bundle'
  type: 'collection' | 'document'
  timestamp: string
  entry: FHIRBundleEntry[]
}

export interface PatientData {
  id: string
  name: string
  gender?: string
  dateOfBirth?: string
  abhaId?: string
  district?: string
  state?: string
  pincode?: string
}

export interface DiagnosisData {
  id: string
  patientId: string
  diagnosisName: string
  icdCode: string
  recordedAt?: string
}

export interface VitalsFHIRInput {
  id: string
  patientId: string
  testName: string
  value: number
  unit: string
  recordedAt?: string
}

export interface CaseFHIRInput {
  id: string
  patient: PatientData
  chiefComplaint: string
  status: string
  createdAt: string
  closedAt?: string
  diagnoses: DiagnosisData[]
  vitals?: VitalsFHIRInput[]
}

export function patientToFHIRPatient(patient: PatientData): FHIRPatient {
  const [given, ...rest] = patient.name.split(' ')
  return {
    resourceType: 'Patient',
    id: patient.id,
    meta: { profile: ['http://hl7.org/fhir/StructureDefinition/Patient'] },
    identifier: patient.abhaId
      ? [{ system: 'https://healthid.ndhm.gov.in', value: patient.abhaId }]
      : undefined,
    name: [{ text: patient.name, given: given ? [given] : [], family: rest.join(' ') || undefined }],
    gender: (patient.gender as FHIRPatient['gender']) ?? 'unknown',
    birthDate: patient.dateOfBirth,
    address: [
      {
        district: patient.district,
        state: patient.state,
        postalCode: patient.pincode,
        country: 'IN',
      },
    ],
  }
}

export function diagnosisToFHIRCondition(dx: DiagnosisData): FHIRCondition {
  return {
    resourceType: 'Condition',
    id: dx.id,
    meta: { profile: ['http://hl7.org/fhir/StructureDefinition/Condition'] },
    clinicalStatus: {
      coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active' }],
    },
    code: {
      coding: [
        {
          system: 'http://id.who.int/icd11/mms',
          code: dx.icdCode,
          display: dx.diagnosisName,
        },
      ],
      text: dx.diagnosisName,
    },
    subject: { reference: `Patient/${dx.patientId}` },
    recordedDate: dx.recordedAt ?? new Date().toISOString(),
  }
}

export function caseToFHIRBundle(caseData: CaseFHIRInput): FHIRBundle {
  const patientResource = patientToFHIRPatient(caseData.patient)
  const encounter: FHIREncounter = {
    resourceType: 'Encounter',
    id: caseData.id,
    status: caseData.status === 'closed' ? 'finished' : 'in-progress',
    class: {
      system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
      code: 'AMB',
      display: 'ambulatory',
    },
    subject: { reference: `Patient/${caseData.patient.id}` },
    period: { start: caseData.createdAt, end: caseData.closedAt },
    reasonCode: [{ text: caseData.chiefComplaint }],
  }

  const entries: FHIRBundleEntry[] = [
    { fullUrl: `urn:uuid:${caseData.patient.id}`, resource: patientResource },
    { fullUrl: `urn:uuid:${caseData.id}`, resource: encounter },
    ...caseData.diagnoses.map((dx) => ({
      fullUrl: `urn:uuid:${dx.id}`,
      resource: diagnosisToFHIRCondition(dx),
    })),
    ...(caseData.vitals ?? []).map((v) => ({
      fullUrl: `urn:uuid:${v.id}`,
      resource: {
        resourceType: 'Observation' as const,
        id: v.id,
        status: 'final' as const,
        code: {
          coding: [
            {
              system: 'http://loinc.org',
              code: '8716-3',
              display: v.testName,
            },
          ],
        },
        subject: { reference: `Patient/${v.patientId}` },
        valueQuantity: { value: v.value, unit: v.unit },
        effectiveDateTime: v.recordedAt,
      },
    })),
  ]

  return {
    resourceType: 'Bundle',
    type: 'collection',
    timestamp: new Date().toISOString(),
    entry: entries,
  }
}
