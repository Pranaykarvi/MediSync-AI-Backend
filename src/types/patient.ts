export type PatientTier = 'rural' | 'semi-urban' | 'urban'

export interface PatientLocation {
  district: string
  state: string
  pincode: string
  tier: PatientTier
}

export interface Patient {
  id: string
  abhaId?: string
  name: string
  age: number
  gender: 'male' | 'female' | 'other'
  dateOfBirth?: string
  contact: string
  language: string
  location: PatientLocation
  chronicConditions: string[]
  allergies: string[]
  bloodGroup: string
  totalCases: number
  lastVisit: string
  registeredAt: string
  organizationId?: string
  registeredBy?: string
}

/** Demographics-only search hit for voice patient lookup (no clinical data). */
export interface PatientSearchResult {
  id: string
  name: string
  dateOfBirth: string | null
  gender: string | null
  chronicConditions: string[]
  abhaId: string | null
  age: number | null
}
