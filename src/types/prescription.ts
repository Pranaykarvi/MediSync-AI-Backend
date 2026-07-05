export interface PrescribedDrug {
  id: string
  brandName: string
  genericName: string
  dosage: string
  frequency: string
  duration: string
  route: 'oral' | 'iv' | 'im' | 'topical' | 'inhaled' | 'sublingual'
  isNlem: boolean
  estimatedCostINR: number
  specialInstructions?: string
}

export interface Prescription {
  id: string
  caseId: string
  patientId: string
  patientName: string
  doctorId: string
  doctorName: string
  diagnosisName: string
  diagnosisIcdCode: string
  drugs: PrescribedDrug[]
  issuedAt: string
  validUntil: string
  status: 'active' | 'completed' | 'cancelled'
  qrCodeData: string
  followUpDays?: number
  notes?: string
}
