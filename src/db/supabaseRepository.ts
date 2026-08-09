import type { SupabaseClient } from '@supabase/supabase-js'
import { getSupabase } from '../config/supabase'
import { logger } from '../lib/logger'
import { requireOrganizationId, scopeToOrganization } from '../lib/tenantScope'
import type {
  IRepository,
  PatientFilters,
  CaseFilters,
  AlertFilters,
  AuditFilters,
  AuditEntryInput,
  PipelineJob,
  AnalyticsData,
  CommunityHealthData,
} from './repository'

type Row = Record<string, unknown>

// ---------------------------------------------------------------
// snake_case <-> camelCase helpers.
// JSONB payload values (differential, agent outputs, …) are stored
// with camelCase keys and pass through untouched.
// ---------------------------------------------------------------
function snakeToCamelKey(key: string): string {
  return key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())
}

function camelToSnakeKey(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
}

function rowToApi(row: Row): Row {
  const result: Row = {}
  for (const [key, value] of Object.entries(row)) {
    result[snakeToCamelKey(key)] = value
  }
  return result
}

/** Convert a camelCase payload to snake_case and keep only real columns. */
function apiToRow(data: Row, columns: readonly string[]): Row {
  const result: Row = {}
  for (const [key, value] of Object.entries(data)) {
    const snake = camelToSnakeKey(key)
    if (columns.includes(snake)) {
      result[snake] = value
    }
  }
  return result
}

const CASE_COLUMNS = [
  'patient_id', 'patient_name', 'patient_age', 'patient_gender',
  'status', 'triage_level', 'chief_complaint', 'clinical_notes', 'language',
  'department', 'assigned_doctor_id', 'assigned_doctor_name',
  'pipeline_status', 'pipeline_started_at', 'pipeline_completed_at',
  'pipeline_duration_ms', 'pipeline_error', 'inter_agent_agreement',
  'final_diagnosis', 'final_icd_code', 'outcome', 'organization_id',
  'collaborator_ids', 'closed_at',
  'symptoms', 'vitals', 'lab_results', 'medications', 'agent_outputs',
  'differential', 'risk_scores', 'agent_conflicts', 'notes', 'documents',
  'top_diagnosis', 'top_diagnosis_confidence',
] as const

const PATIENT_COLUMNS = [
  'abha_id', 'name', 'date_of_birth', 'gender', 'contact', 'email',
  'language', 'blood_group', 'district', 'state', 'pincode', 'tier',
  'chronic_conditions', 'allergies', 'registered_by', 'organization_id',
] as const

const ALERT_COLUMNS = [
  'case_id', 'patient_id', 'patient_name', 'type', 'severity', 'message',
  'detail', 'triggered_by', 'triggered_at', 'status', 'reviewed_by',
  'reviewed_at', 'organization_id',
] as const

const PRESCRIPTION_COLUMNS = [
  'case_id', 'patient_id', 'patient_name', 'doctor_id', 'doctor_name',
  'diagnosis_name', 'diagnosis_icd', 'drugs', 'issued_at', 'valid_until',
  'status', 'qr_code_data', 'follow_up_days', 'notes', 'organization_id',
] as const

const TELEMEDICINE_COLUMNS = [
  'case_id', 'patient_id', 'patient_name', 'doctor_id', 'doctor_name',
  'specialist_id', 'specialist_name', 'session_type', 'status',
  'scheduled_at', 'started_at', 'ended_at', 'duration_min', 'notes',
  'recording_url', 'organization_id',
] as const

const LAB_ORDER_COLUMNS = [
  'case_id', 'organization_id', 'patient_id', 'ordered_by', 'ordered_via',
  'tests', 'priority', 'status', 'notes', 'ordered_at', 'expected_by', 'resulted_at',
] as const

const WAITLIST_COLUMNS = [
  'organization_id', 'patient_id', 'patient_name', 'patient_phone', 'specialty',
  'preferred_doctor_id', 'urgency', 'added_at', 'notified_at', 'status', 'notes',
] as const

const PATIENT_FEEDBACK_COLUMNS = [
  'organization_id', 'patient_id', 'appointment_id', 'doctor_id', 'rating',
  'would_recommend', 'feedback_text', 'collected_via', 'reviewed_by_admin',
] as const

const CLINICAL_SCORE_COLUMNS = [
  'case_id', 'organization_id', 'score_type', 'score_value', 'interpretation',
  'components', 'calculated_by',
] as const

const RESEARCH_EXPORT_COLUMNS = [
  'requested_by', 'date_from', 'date_to', 'conditions', 'districts',
  'fields_included', 'export_format', 'record_count', 'status',
  'download_url', 'expires_at', 'error_message', 'organization_id',
] as const

const USER_COLUMNS = [
  'clerk_user_id', 'email', 'name', 'role', 'specialty',
  'organization_id', 'is_active',
] as const

const BED_COLUMNS = [
  'status', 'patient_id', 'patient_name', 'risk_score', 'case_id', 'admitted_at',
] as const

const OT_SCHEDULE_COLUMNS = [
  'patient_id', 'patient_name', 'case_id', 'procedure_name', 'surgeon_id',
  'surgeon_name', 'ot_number', 'scheduled_start', 'scheduled_end',
  'actual_start', 'actual_end', 'status', 'notes', 'organization_id',
] as const

const PHARMACY_COLUMNS = [
  'stock_units', 'min_threshold', 'last_restocked',
] as const

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function bedRowToApi(row: Row): Row {
  return {
    id: row.id,
    wardName: row.ward,
    bedNumber: row.bed_number,
    patientId: row.patient_id ?? undefined,
    caseId: row.case_id ?? undefined,
    patientName: row.patient_name ?? undefined,
    admittedAt: row.admitted_at ?? undefined,
    riskScore: row.risk_score != null ? Number(row.risk_score) : undefined,
    isOccupied: row.status === 'occupied',
  }
}

function otRowToApi(row: Row): Row {
  return {
    id: row.id,
    patientName: row.patient_name,
    procedure: row.procedure_name,
    scheduledAt: row.scheduled_start,
    surgeon: row.surgeon_name,
    status: row.status,
  }
}

function pharmacyRowToApi(row: Row): Row {
  return {
    id: row.id,
    drugName: row.drug_name,
    stock: row.stock_units,
    minStock: row.min_threshold,
    isLowStock: Number(row.stock_units) < Number(row.min_threshold),
  }
}

function computeAge(dateOfBirth: unknown): number | undefined {
  if (typeof dateOfBirth !== 'string' || !dateOfBirth) return undefined
  const dob = new Date(dateOfBirth).getTime()
  if (Number.isNaN(dob)) return undefined
  return Math.floor((Date.now() - dob) / (365.25 * 24 * 60 * 60 * 1000))
}

function patientRowToApi(row: Row): Row {
  const api = rowToApi(row)
  const casesRel = row.cases as Array<{ count?: number }> | undefined
  return {
    ...api,
    age: computeAge(row.date_of_birth),
    location: {
      district: row.district ?? '',
      state: row.state ?? '',
      pincode: row.pincode ?? '',
      tier: row.tier ?? 'urban',
    },
    totalCases: Array.isArray(casesRel) ? (casesRel[0]?.count ?? 0) : 0,
    lastVisit: row.updated_at,
    registeredAt: row.created_at,
  }
}

function patientApiToRow(data: Row): Row {
  const flat: Row = { ...data }
  const location = data.location as Row | undefined
  if (location && typeof location === 'object') {
    flat.district = location.district
    flat.state = location.state
    flat.pincode = location.pincode
    flat.tier = location.tier
  }
  return apiToRow(flat, PATIENT_COLUMNS)
}

function caseListItemFromRow(row: Row): Row {
  const api = rowToApi(row)
  delete api.differential
  delete api.agentOutputs
  delete api.vitals
  delete api.labResults
  delete api.notes
  return api
}

const CASE_LIST_SELECT =
  'id, patient_id, patient_name, patient_age, patient_gender, status, triage_level, ' +
  'chief_complaint, department, assigned_doctor_name, pipeline_status, ' +
  'top_diagnosis, top_diagnosis_confidence, created_at, updated_at'

export class SupabaseRepository implements IRepository {
  private readonly db: SupabaseClient

  constructor() {
    const client = getSupabase()
    if (!client) {
      throw new Error(
        'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.'
      )
    }
    this.db = client
  }

  isPersistent(): boolean {
    return true
  }

  // -------------------------------------------------------------
  // Patients
  // -------------------------------------------------------------
  async listPatients(filters?: PatientFilters): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters?.organizationId)
    let query = this.db.from('patients').select('*, cases(count)').eq('organization_id', orgId)
    if (filters?.district) query = query.eq('district', filters.district)
    if (filters?.state) query = query.eq('state', filters.state)
    if (filters?.tier) query = query.eq('tier', filters.tier)
    if (filters?.search) {
      const q = filters.search.replace(/[%,]/g, ' ')
      query = query.or(`name.ilike.%${q}%,abha_id.ilike.%${q}%`)
    }
    const { data, error } = await query.order('created_at', { ascending: false })
    if (error) throw new Error(`listPatients: ${error.message}`)
    return (data ?? []).map(patientRowToApi)
  }

  async getPatientById(id: string, organizationId?: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    let query = this.db.from('patients').select('*, cases(count)').eq('id', id)
    query = scopeToOrganization(query, organizationId)
    const { data, error } = await query.maybeSingle()
    if (error) throw new Error(`getPatientById: ${error.message}`)
    return data ? patientRowToApi(data) : null
  }

  async getPatientByAbhaId(abhaId: string, organizationId?: string): Promise<unknown | null> {
    let query = this.db.from('patients').select('*, cases(count)').eq('abha_id', abhaId)
    query = scopeToOrganization(query, organizationId)
    const { data, error } = await query.maybeSingle()
    if (error) throw new Error(`getPatientByAbhaId: ${error.message}`)
    return data ? patientRowToApi(data) : null
  }

  async createPatient(data: Record<string, unknown>): Promise<unknown> {
    requireOrganizationId(data.organizationId as string | undefined)
    const { data: row, error } = await this.db
      .from('patients')
      .insert(patientApiToRow(data))
      .select()
      .single()
    if (error) throw new Error(`createPatient: ${error.message}`)
    return patientRowToApi(row)
  }

  async updatePatient(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    let query = this.db
      .from('patients')
      .update(patientApiToRow(data))
      .eq('id', id)
    query = scopeToOrganization(query, organizationId)
    const { data: row, error } = await query.select().maybeSingle()
    if (error) throw new Error(`updatePatient: ${error.message}`)
    return row ? patientRowToApi(row) : null
  }

  // -------------------------------------------------------------
  // Cases
  // -------------------------------------------------------------
  async listCaseListItems(filters?: CaseFilters): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters?.organizationId)
    let query = this.db.from('cases').select(CASE_LIST_SELECT).eq('organization_id', orgId)
    if (filters?.status) query = query.eq('status', filters.status)
    if (filters?.triageLevel) query = query.eq('triage_level', filters.triageLevel)
    if (filters?.department) query = query.eq('department', filters.department)
    if (filters?.pipelineStatus) query = query.eq('pipeline_status', filters.pipelineStatus)
    if (filters?.search) {
      const q = filters.search.replace(/[%,]/g, ' ')
      query = query.or(`patient_name.ilike.%${q}%,chief_complaint.ilike.%${q}%`)
    }
    const { data, error } = await query.order('updated_at', { ascending: false })
    if (error) throw new Error(`listCaseListItems: ${error.message}`)
    return ((data ?? []) as unknown as Row[]).map(caseListItemFromRow)
  }

  async listCases(filters?: CaseFilters): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters?.organizationId)
    let query = this.db.from('cases').select('*').eq('organization_id', orgId)
    if (filters?.status) query = query.eq('status', filters.status)
    if (filters?.triageLevel) query = query.eq('triage_level', filters.triageLevel)
    if (filters?.department) query = query.eq('department', filters.department)
    if (filters?.pipelineStatus) query = query.eq('pipeline_status', filters.pipelineStatus)
    if (filters?.doctorId) query = query.eq('assigned_doctor_id', filters.doctorId)
    const { data, error } = await query.order('updated_at', { ascending: false })
    if (error) throw new Error(`listCases: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  async getCaseById(id: string, organizationId?: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    let query = this.db.from('cases').select('*').eq('id', id)
    query = scopeToOrganization(query, organizationId)
    const { data, error } = await query.maybeSingle()
    if (error) throw new Error(`getCaseById: ${error.message}`)
    return data ? rowToApi(data) : null
  }

  async createCase(
    data: Record<string, unknown>,
    _listItem: Record<string, unknown>
  ): Promise<unknown> {
    requireOrganizationId(data.organizationId as string | undefined)
    const { data: row, error } = await this.db
      .from('cases')
      .insert(apiToRow(data, CASE_COLUMNS))
      .select()
      .single()
    if (error) throw new Error(`createCase: ${error.message}`)
    return rowToApi(row)
  }

  async updateCase(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    let query = this.db
      .from('cases')
      .update(apiToRow(data, CASE_COLUMNS))
      .eq('id', id)
    query = scopeToOrganization(query, organizationId)
    const { data: row, error } = await query.select().maybeSingle()
    if (error) throw new Error(`updateCase: ${error.message}`)
    return row ? rowToApi(row) : null
  }

  // -------------------------------------------------------------
  // Alerts
  // -------------------------------------------------------------
  async listAlerts(filters?: AlertFilters): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters?.organizationId)
    let query = this.db.from('alerts').select('*').eq('organization_id', orgId)
    if (filters?.severity) query = query.eq('severity', filters.severity)
    if (filters?.status) query = query.eq('status', filters.status)
    if (filters?.type) query = query.eq('type', filters.type)
    if (filters?.caseId && UUID_RE.test(filters.caseId)) query = query.eq('case_id', filters.caseId)
    if (filters?.patientId && UUID_RE.test(filters.patientId)) {
      query = query.eq('patient_id', filters.patientId)
    }
    const { data, error } = await query.order('triggered_at', { ascending: false })
    if (error) throw new Error(`listAlerts: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  async getAlertById(id: string, organizationId?: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    let query = this.db.from('alerts').select('*').eq('id', id)
    query = scopeToOrganization(query, organizationId)
    const { data, error } = await query.maybeSingle()
    if (error) throw new Error(`getAlertById: ${error.message}`)
    return data ? rowToApi(data) : null
  }

  async createAlert(data: Record<string, unknown>): Promise<unknown> {
    requireOrganizationId(data.organizationId as string | undefined)
    const { data: row, error } = await this.db
      .from('alerts')
      .insert(apiToRow(data, ALERT_COLUMNS))
      .select()
      .single()
    if (error) throw new Error(`createAlert: ${error.message}`)
    return rowToApi(row)
  }

  async updateAlert(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    let query = this.db
      .from('alerts')
      .update(apiToRow(data, ALERT_COLUMNS))
      .eq('id', id)
    query = scopeToOrganization(query, organizationId)
    const { data: row, error } = await query.select().maybeSingle()
    if (error) throw new Error(`updateAlert: ${error.message}`)
    return row ? rowToApi(row) : null
  }

  // -------------------------------------------------------------
  // Prescriptions
  // -------------------------------------------------------------
  async listPrescriptions(organizationId?: string): Promise<unknown[]> {
    let query = this.db.from('prescriptions').select('*')
    query = scopeToOrganization(query, organizationId)
    const { data, error } = await query.order('issued_at', { ascending: false })
    if (error) throw new Error(`listPrescriptions: ${error.message}`)
    return (data ?? []).map((row) => ({ ...rowToApi(row), diagnosisIcdCode: row.diagnosis_icd }))
  }

  async getPrescriptionById(id: string, organizationId?: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    let query = this.db.from('prescriptions').select('*').eq('id', id)
    query = scopeToOrganization(query, organizationId)
    const { data, error } = await query.maybeSingle()
    if (error) throw new Error(`getPrescriptionById: ${error.message}`)
    return data ? { ...rowToApi(data), diagnosisIcdCode: data.diagnosis_icd } : null
  }

  async createPrescription(data: Record<string, unknown>): Promise<unknown> {
    requireOrganizationId(data.organizationId as string | undefined)
    const payload: Row = { ...data }
    if (payload.diagnosisIcdCode !== undefined) {
      payload.diagnosisIcd = payload.diagnosisIcdCode
    }
    const { data: row, error } = await this.db
      .from('prescriptions')
      .insert(apiToRow(payload, PRESCRIPTION_COLUMNS))
      .select()
      .single()
    if (error) throw new Error(`createPrescription: ${error.message}`)
    return { ...rowToApi(row), diagnosisIcdCode: row.diagnosis_icd }
  }

  async updatePrescription(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    let query = this.db
      .from('prescriptions')
      .update(apiToRow(data, PRESCRIPTION_COLUMNS))
      .eq('id', id)
    query = scopeToOrganization(query, organizationId)
    const { data: row, error } = await query.select().maybeSingle()
    if (error) throw new Error(`updatePrescription: ${error.message}`)
    return row ? { ...rowToApi(row), diagnosisIcdCode: row.diagnosis_icd } : null
  }

  // -------------------------------------------------------------
  // Telemedicine
  // -------------------------------------------------------------
  async listTelemedicineSessions(organizationId?: string): Promise<unknown[]> {
    let query = this.db.from('telemedicine_sessions').select('*')
    query = scopeToOrganization(query, organizationId)
    const { data, error } = await query.order('scheduled_at', { ascending: true })
    if (error) throw new Error(`listTelemedicineSessions: ${error.message}`)
    return (data ?? []).map((row) => ({ ...rowToApi(row), duration: row.duration_min }))
  }

  async getTelemedicineSessionById(id: string, organizationId?: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    let query = this.db.from('telemedicine_sessions').select('*').eq('id', id)
    query = scopeToOrganization(query, organizationId)
    const { data, error } = await query.maybeSingle()
    if (error) throw new Error(`getTelemedicineSessionById: ${error.message}`)
    return data ? { ...rowToApi(data), duration: data.duration_min } : null
  }

  async createTelemedicineSession(data: Record<string, unknown>): Promise<unknown> {
    requireOrganizationId(data.organizationId as string | undefined)
    const payload: Row = { ...data }
    if (payload.duration !== undefined) payload.durationMin = payload.duration
    const { data: row, error } = await this.db
      .from('telemedicine_sessions')
      .insert(apiToRow(payload, TELEMEDICINE_COLUMNS))
      .select()
      .single()
    if (error) throw new Error(`createTelemedicineSession: ${error.message}`)
    return { ...rowToApi(row), duration: row.duration_min }
  }

  async updateTelemedicineSession(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const payload: Row = { ...data }
    if (payload.duration !== undefined) payload.durationMin = payload.duration
    let query = this.db
      .from('telemedicine_sessions')
      .update(apiToRow(payload, TELEMEDICINE_COLUMNS))
      .eq('id', id)
    query = scopeToOrganization(query, organizationId)
    const { data: row, error } = await query.select().maybeSingle()
    if (error) throw new Error(`updateTelemedicineSession: ${error.message}`)
    return row ? { ...rowToApi(row), duration: row.duration_min } : null
  }

  // -------------------------------------------------------------
  // Operations
  // -------------------------------------------------------------
  async listBeds(organizationId?: string): Promise<unknown[]> {
    const orgId = requireOrganizationId(organizationId)
    const { data, error } = await this.db
      .from('beds')
      .select('*')
      .eq('organization_id', orgId)
      .order('bed_number')
    if (error) throw new Error(`listBeds: ${error.message}`)
    return (data ?? []).map(bedRowToApi)
  }

  async updateBed(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null> {
    const orgId = requireOrganizationId(organizationId)
    if (!UUID_RE.test(id)) return null
    const { data: row, error } = await this.db
      .from('beds')
      .update(apiToRow(data, BED_COLUMNS))
      .eq('id', id)
      .eq('organization_id', orgId)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateBed: ${error.message}`)
    return row ? bedRowToApi(row) : null
  }

  async listOtSchedule(organizationId?: string): Promise<unknown[]> {
    const orgId = requireOrganizationId(organizationId)
    const { data, error } = await this.db
      .from('ot_schedule')
      .select('*')
      .eq('organization_id', orgId)
      .order('scheduled_start')
    if (error) throw new Error(`listOtSchedule: ${error.message}`)
    return (data ?? []).map(otRowToApi)
  }

  async createOtBooking(data: Record<string, unknown>): Promise<unknown> {
    requireOrganizationId(data.organizationId as string | undefined)
    const { data: row, error } = await this.db
      .from('ot_schedule')
      .insert(apiToRow(data, OT_SCHEDULE_COLUMNS))
      .select()
      .single()
    if (error) throw new Error(`createOtBooking: ${error.message}`)
    return otRowToApi(row)
  }

  async updateOtBooking(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null> {
    const orgId = requireOrganizationId(organizationId)
    if (!UUID_RE.test(id)) return null
    const { data: row, error } = await this.db
      .from('ot_schedule')
      .update(apiToRow(data, OT_SCHEDULE_COLUMNS))
      .eq('id', id)
      .eq('organization_id', orgId)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateOtBooking: ${error.message}`)
    return row ? otRowToApi(row) : null
  }

  async listPharmacyInventory(organizationId?: string): Promise<unknown[]> {
    const orgId = requireOrganizationId(organizationId)
    const { data, error } = await this.db
      .from('pharmacy_inventory')
      .select('*')
      .eq('organization_id', orgId)
      .order('drug_name')
    if (error) throw new Error(`listPharmacyInventory: ${error.message}`)
    return (data ?? []).map(pharmacyRowToApi)
  }

  async updatePharmacyStock(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null> {
    const orgId = requireOrganizationId(organizationId)
    if (!UUID_RE.test(id)) return null
    const { data: row, error } = await this.db
      .from('pharmacy_inventory')
      .update(apiToRow(data, PHARMACY_COLUMNS))
      .eq('id', id)
      .eq('organization_id', orgId)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updatePharmacyStock: ${error.message}`)
    return row ? pharmacyRowToApi(row) : null
  }

  // -------------------------------------------------------------
  // Analytics (live SQL aggregates via RPC — see migration 006)
  // -------------------------------------------------------------
  async getAnalytics(organizationId?: string): Promise<AnalyticsData> {
    const orgId = requireOrganizationId(organizationId)
    const [summary, accuracy, calibration, disagreement, volume, conditions] = await Promise.all([
      this.rpc('analytics_summary', { p_organization_id: orgId }),
      this.rpc('diagnostic_accuracy_daily', { days: 30, p_organization_id: orgId }),
      this.rpc('confidence_calibration', { p_organization_id: orgId }),
      this.rpc('agent_disagreement_by_department', { p_organization_id: orgId }),
      this.rpc('case_volume_daily', { days: 30, p_organization_id: orgId }),
      this.rpc('top_conditions', { max_rows: 10, p_organization_id: orgId }),
    ])

    return {
      summary: (summary as Row | null) ?? {
        totalCasesThisMonth: 0,
        top1AccuracyThisMonth: 0,
        avgConfidenceScore: 0,
        doctorOverrideRate: 0,
        criticalAlertsToday: 0,
        pipelineAvgDurationMs: 0,
      },
      accuracy: ((accuracy as Row[] | null) ?? []).map((r) => ({
        date: r.date,
        top1Accuracy: Number(r.top1_accuracy ?? 0),
        top3Accuracy: Number(r.top3_accuracy ?? 0),
        caseCount: Number(r.case_count ?? 0),
      })),
      calibration: ((calibration as Row[] | null) ?? []).map((r) => ({
        predictedConfidence: Number(r.predicted_confidence ?? 0),
        actualAccuracy: Number(r.actual_accuracy ?? 0),
        sampleCount: Number(r.sample_count ?? 0),
      })),
      agentDisagreement: ((disagreement as Row[] | null) ?? []).map((r) => ({
        department: r.department,
        disagreementRate: Number(r.disagreement_rate ?? 0),
        totalCases: Number(r.total_cases ?? 0),
      })),
      caseVolume: ((volume as Row[] | null) ?? []).map((r) => ({
        date: r.date,
        count: Number(r.count ?? 0),
      })),
      conditions: ((conditions as Row[] | null) ?? []).map((r) => ({
        condition: r.condition,
        count: Number(r.count ?? 0),
        percentage: Number(r.percentage ?? 0),
      })),
    }
  }

  private async rpc(fn: string, args?: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await this.db.rpc(fn, args)
    if (error) {
      logger.warn(`Analytics RPC ${fn} failed`, { error: error.message })
      return null
    }
    return data
  }

  // -------------------------------------------------------------
  // Users
  // -------------------------------------------------------------
  private userRowToApi(row: Row): Row {
    return {
      id: row.id,
      clerkId: row.clerk_user_id,
      email: row.email,
      name: row.name,
      role: row.role,
      specialty: row.specialty ?? undefined,
      orgId: row.organization_id,
      isActive: row.is_active,
      createdAt: row.created_at,
    }
  }

  async listUsers(organizationId?: string): Promise<unknown[]> {
    let query = this.db.from('users').select('*')
    query = scopeToOrganization(query, organizationId)
    const { data, error } = await query.order('created_at')
    if (error) throw new Error(`listUsers: ${error.message}`)
    return (data ?? []).map((row) => this.userRowToApi(row))
  }

  async getUserById(id: string, organizationId?: string): Promise<unknown | null> {
    let query = this.db.from('users').select('*')
    query = UUID_RE.test(id)
      ? query.or(`id.eq.${id},clerk_user_id.eq.${id}`)
      : query.eq('clerk_user_id', id)
    query = scopeToOrganization(query, organizationId)
    const { data, error } = await query.maybeSingle()
    if (error) throw new Error(`getUserById: ${error.message}`)
    return data ? this.userRowToApi(data) : null
  }

  async updateUser(id: string, data: Record<string, unknown>): Promise<unknown | null> {
    const payload: Row = { ...data }
    if (payload.orgId !== undefined) payload.organizationId = payload.orgId
    if (payload.clerkId !== undefined) payload.clerkUserId = payload.clerkId
    let query = this.db.from('users').update(apiToRow(payload, USER_COLUMNS))
    query = UUID_RE.test(id) ? query.eq('id', id) : query.eq('clerk_user_id', id)
    const { data: row, error } = await query.select().maybeSingle()
    if (error) throw new Error(`updateUser: ${error.message}`)
    return row ? this.userRowToApi(row) : null
  }

  // -------------------------------------------------------------
  // Audit
  // -------------------------------------------------------------
  private auditRowToApi(row: Row): Record<string, unknown> {
    return {
      id: row.id,
      timestamp: row.created_at,
      actor: row.actor_name ?? row.actor_id,
      actorId: row.actor_id,
      actorRole: row.actor_role ?? undefined,
      actionType: row.action_type,
      entityType: row.entity_type ?? undefined,
      entityId: row.entity_id ?? undefined,
      resource: row.entity_id ?? undefined,
      description: row.description ?? undefined,
      details: row.description ?? undefined,
      ipAddress: row.ip_address ?? undefined,
      metadata: row.metadata ?? {},
    }
  }

  async listAudit(filters?: AuditFilters): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters?.organizationId)
    const limit = filters?.limit ?? 100
    const offset = filters?.offset ?? 0
    let query = this.db.from('audit_log').select('*').eq('organization_id', orgId)
    if (filters?.actorId) query = query.eq('actor_id', filters.actorId)
    if (filters?.actionType) query = query.eq('action_type', filters.actionType)
    if (filters?.entityId) query = query.eq('entity_id', filters.entityId)
    if (filters?.entityType) query = query.eq('entity_type', filters.entityType)
    const { data, error } = await query
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1)
    if (error) throw new Error(`listAudit: ${error.message}`)
    return (data ?? []).map((row) => this.auditRowToApi(row))
  }

  async writeAudit(entry: AuditEntryInput): Promise<Record<string, unknown>> {
    const first = (v: string | string[] | undefined): string | undefined =>
      Array.isArray(v) ? v[0] : v
    const { data: row, error } = await this.db
      .from('audit_log')
      .insert({
        actor_id: entry.actorId ?? 'system',
        actor_name: entry.actor ?? entry.actorName ?? 'system',
        action_type: entry.actionType,
        entity_type: entry.entityType,
        entity_id: first(entry.entityId) ?? first(entry.resource),
        description: first(entry.description) ?? first(entry.details),
        metadata: entry.metadata ?? {},
        organization_id: entry.organizationId ?? null,
      })
      .select()
      .single()
    if (error) throw new Error(`writeAudit: ${error.message}`)
    return this.auditRowToApi(row)
  }

  // -------------------------------------------------------------
  // Research exports
  // -------------------------------------------------------------
  async listResearchExports(organizationId?: string): Promise<unknown[]> {
    let query = this.db.from('research_exports').select('*')
    query = scopeToOrganization(query, organizationId)
    const { data, error } = await query.order('created_at', { ascending: false })
    if (error) throw new Error(`listResearchExports: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  async createResearchExport(data: Record<string, unknown>): Promise<unknown> {
    requireOrganizationId(data.organizationId as string | undefined)
    const { data: row, error } = await this.db
      .from('research_exports')
      .insert(apiToRow(data, RESEARCH_EXPORT_COLUMNS))
      .select()
      .single()
    if (error) throw new Error(`createResearchExport: ${error.message}`)
    return rowToApi(row)
  }

  // -------------------------------------------------------------
  // Community health
  // -------------------------------------------------------------
  async getCommunityHealth(organizationId?: string): Promise<CommunityHealthData> {
    const orgId = requireOrganizationId(organizationId)
    const patientsQuery = this.db.from('community_patients').select('*').eq('organization_id', orgId)
    const visitsQuery = this.db.from('community_health_visits').select('*').eq('organization_id', orgId)
    const referralsQuery = this.db.from('community_health_referrals').select('*').eq('organization_id', orgId)

    const [patients, visits, referrals] = await Promise.all([
      patientsQuery.order('name'),
      visitsQuery.order('scheduled_at', { ascending: true }),
      referralsQuery.order('referred_at', { ascending: false }),
    ])
    if (patients.error) throw new Error(`getCommunityHealth: ${patients.error.message}`)
    if (visits.error) throw new Error(`getCommunityHealth: ${visits.error.message}`)
    if (referrals.error) throw new Error(`getCommunityHealth: ${referrals.error.message}`)

    return {
      patients: (patients.data ?? []).map(rowToApi),
      homeVisits: (visits.data ?? []).map(rowToApi),
      referrals: (referrals.data ?? []).map((row) => ({
        ...rowToApi(row),
        createdAt: row.referred_at,
      })),
    }
  }

  async createCommunityVisit(data: Record<string, unknown>): Promise<unknown> {
    const orgId = requireOrganizationId(data.organizationId as string | undefined)
    const { data: row, error } = await this.db
      .from('community_health_visits')
      .insert({
        patient_id: String(data.patientId ?? ''),
        patient_name: String(data.patientName ?? ''),
        purpose: String(data.purpose ?? 'Visit'),
        status: String(data.status ?? 'scheduled'),
        scheduled_at: String(data.scheduledAt ?? new Date().toISOString()),
        organization_id: orgId,
      })
      .select()
      .single()
    if (error) throw new Error(`createCommunityVisit: ${error.message}`)
    return rowToApi(row)
  }

  async updateCommunityVisit(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null> {
    const orgId = requireOrganizationId(organizationId)
    if (!UUID_RE.test(id)) return null
    const payload: Row = {}
    if (data.status !== undefined) payload.status = data.status
    if (data.completedAt !== undefined) payload.completed_at = data.completedAt
    if (data.notes !== undefined) payload.notes = data.notes
    if (data.vitalsRecorded !== undefined) payload.vitals_recorded = data.vitalsRecorded
    const { data: row, error } = await this.db
      .from('community_health_visits')
      .update(payload)
      .eq('id', id)
      .eq('organization_id', orgId)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateCommunityVisit: ${error.message}`)
    return row ? rowToApi(row) : null
  }

  async createCommunityReferral(data: Record<string, unknown>): Promise<unknown> {
    const orgId = requireOrganizationId(data.organizationId as string | undefined)
    const { data: row, error } = await this.db
      .from('community_health_referrals')
      .insert({
        patient_id: String(data.patientId ?? ''),
        patient_name: String(data.patientName ?? ''),
        facility: String(data.facility ?? ''),
        reason: String(data.reason ?? ''),
        status: String(data.status ?? 'pending'),
        organization_id: orgId,
      })
      .select()
      .single()
    if (error) throw new Error(`createCommunityReferral: ${error.message}`)
    return { ...rowToApi(row), createdAt: row.referred_at }
  }

  async updateCommunityHealthReferral(
    id: string,
    data: Record<string, unknown>
  ): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const payload: Row = {}
    if (data.status !== undefined) payload.status = data.status
    if (data.notes !== undefined) payload.notes = data.notes
    const { data: row, error } = await this.db
      .from('community_health_referrals')
      .update(payload)
      .eq('id', id)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateCommunityHealthReferral: ${error.message}`)
    return row ? { ...rowToApi(row), createdAt: row.referred_at } : null
  }

  // -------------------------------------------------------------
  // Pipeline job state (persisted on the cases row)
  // -------------------------------------------------------------
  async getPipelineJob(caseId: string): Promise<PipelineJob | null> {
    if (!UUID_RE.test(caseId)) return null
    const { data, error } = await this.db
      .from('cases')
      .select('pipeline_status, pipeline_started_at, pipeline_completed_at, pipeline_error')
      .eq('id', caseId)
      .maybeSingle()
    if (error) throw new Error(`getPipelineJob: ${error.message}`)
    if (!data || !data.pipeline_started_at) return null
    return {
      status: String(data.pipeline_status),
      startedAt: String(data.pipeline_started_at),
      completedAt: data.pipeline_completed_at ? String(data.pipeline_completed_at) : undefined,
      error: data.pipeline_error ? String(data.pipeline_error) : undefined,
    }
  }

  async setPipelineJob(caseId: string, job: PipelineJob): Promise<void> {
    if (!UUID_RE.test(caseId)) return
    const { error } = await this.db
      .from('cases')
      .update({
        pipeline_status: job.status,
        pipeline_started_at: job.startedAt,
        pipeline_completed_at: job.completedAt ?? null,
        pipeline_error: job.error ?? null,
      })
      .eq('id', caseId)
    if (error) throw new Error(`setPipelineJob: ${error.message}`)
  }

  async failStaleRunningPipelines(timeoutMs: number): Promise<number> {
    const cutoff = new Date(Date.now() - timeoutMs).toISOString()
    const { data, error } = await this.db
      .from('cases')
      .update({
        pipeline_status: 'error',
        pipeline_error: 'Pipeline timeout',
        pipeline_completed_at: new Date().toISOString(),
      })
      .eq('pipeline_status', 'running')
      .lt('pipeline_started_at', cutoff)
      .select('id')
    if (error) throw new Error(`failStaleRunningPipelines: ${error.message}`)
    return data?.length ?? 0
  }

  async createPipelineRun(data: Record<string, unknown>): Promise<import('./repository').PipelineRun> {
    const { data: row, error } = await this.db
      .from('pipeline_runs')
      .insert({
        case_id: data.caseId,
        orchestrator_version: data.orchestratorVersion,
        pipeline_mode: data.pipelineMode ?? 'macs_dx',
        status: data.status ?? 'running',
        blackboard_trace: data.blackboardTrace ?? null,
        started_at: data.startedAt ?? new Date().toISOString(),
        completed_at: data.completedAt ?? null,
      })
      .select()
      .single()
    if (error) throw new Error(`createPipelineRun: ${error.message}`)
    return this.pipelineRunFromRow(row)
  }

  async updatePipelineRun(
    id: string,
    data: Record<string, unknown>
  ): Promise<import('./repository').PipelineRun | null> {
    if (!UUID_RE.test(id)) return null
    const patch: Row = {}
    if (data.status !== undefined) patch.status = data.status
    if (data.blackboardTrace !== undefined) patch.blackboard_trace = data.blackboardTrace
    if (data.completedAt !== undefined) patch.completed_at = data.completedAt
    const { data: row, error } = await this.db
      .from('pipeline_runs')
      .update(patch)
      .eq('id', id)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updatePipelineRun: ${error.message}`)
    return row ? this.pipelineRunFromRow(row) : null
  }

  async getRunningPipelineRunForCase(
    caseId: string
  ): Promise<import('./repository').PipelineRun | null> {
    if (!UUID_RE.test(caseId)) return null
    const { data, error } = await this.db
      .from('pipeline_runs')
      .select('*')
      .eq('case_id', caseId)
      .eq('status', 'running')
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) throw new Error(`getRunningPipelineRunForCase: ${error.message}`)
    return data ? this.pipelineRunFromRow(data) : null
  }

  private pipelineRunFromRow(row: Row): import('./repository').PipelineRun {
    const api = rowToApi(row)
    return {
      id: String(api.id),
      caseId: String(api.caseId),
      orchestratorVersion: String(api.orchestratorVersion),
      pipelineMode: String(api.pipelineMode),
      status: api.status as 'running' | 'complete' | 'error',
      blackboardTrace: api.blackboardTrace as Record<string, unknown> | undefined,
      startedAt: String(api.startedAt),
      completedAt: api.completedAt ? String(api.completedAt) : undefined,
    }
  }

  // -------------------------------------------------------------
  // Demo requests
  // -------------------------------------------------------------
  async createDemoRequest(data: Record<string, unknown>): Promise<unknown> {
    const { data: row, error } = await this.db
      .from('demo_requests')
      .insert({
        hospital_name: data.hospitalName,
        contact_name: data.contactName,
        contact_email: data.contactEmail,
        contact_phone: data.contactPhone ?? null,
        tier_interest: data.tierInterest ?? null,
        message: data.message ?? null,
      })
      .select()
      .single()
    if (error) throw new Error(`createDemoRequest: ${error.message}`)
    return rowToApi(row)
  }

  async listDemoRequests(filters?: { status?: string }): Promise<unknown[]> {
    let query = this.db.from('demo_requests').select('*')
    if (filters?.status) query = query.eq('status', filters.status)
    const { data, error } = await query.order('created_at', { ascending: false })
    if (error) throw new Error(`listDemoRequests: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  async getDemoRequestById(id: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data, error } = await this.db
      .from('demo_requests')
      .select('*')
      .eq('id', id)
      .maybeSingle()
    if (error) throw new Error(`getDemoRequestById: ${error.message}`)
    return data ? rowToApi(data) : null
  }

  async updateDemoRequest(id: string, data: Record<string, unknown>): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const payload: Row = {}
    if (data.status !== undefined) payload.status = data.status
    if (data.reviewedBy !== undefined) payload.reviewed_by = data.reviewedBy
    if (data.reviewedAt !== undefined) payload.reviewed_at = data.reviewedAt
    const { data: row, error } = await this.db
      .from('demo_requests')
      .update(payload)
      .eq('id', id)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateDemoRequest: ${error.message}`)
    return row ? rowToApi(row) : null
  }

  // -------------------------------------------------------------
  // Organizations
  // -------------------------------------------------------------
  async createOrganization(data: Record<string, unknown>): Promise<unknown> {
    const { data: row, error } = await this.db
      .from('organizations')
      .insert({
        name: data.name,
        type: data.type ?? 'district_hospital',
        tier: data.tier ?? 'urban',
        district: data.district ?? null,
        state: data.state ?? null,
        pincode: data.pincode ?? null,
        subscription_plan: data.subscriptionPlan ?? 'clinic',
        is_active: data.isActive ?? true,
      })
      .select()
      .single()
    if (error) throw new Error(`createOrganization: ${error.message}`)
    return rowToApi(row)
  }

  async listOrganizations(): Promise<unknown[]> {
    const { data, error } = await this.db
      .from('organizations')
      .select('*')
      .order('created_at', { ascending: false })
    if (error) throw new Error(`listOrganizations: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  async getOrganizationById(id: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data, error } = await this.db
      .from('organizations')
      .select('*')
      .eq('id', id)
      .maybeSingle()
    if (error) throw new Error(`getOrganizationById: ${error.message}`)
    return data ? rowToApi(data) : null
  }

  async updateOrganization(id: string, data: Record<string, unknown>): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const payload: Row = {}
    if (data.tier !== undefined) payload.tier = data.tier
    if (data.subscriptionPlan !== undefined) payload.subscription_plan = data.subscriptionPlan
    if (data.isActive !== undefined) payload.is_active = data.isActive
    if (data.name !== undefined) payload.name = data.name
    const { data: row, error } = await this.db
      .from('organizations')
      .update(payload)
      .eq('id', id)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateOrganization: ${error.message}`)
    return row ? rowToApi(row) : null
  }

  async countOrganizationMembers(organizationId: string): Promise<number> {
    const { count, error } = await this.db
      .from('organization_members')
      .select('*', { count: 'exact', head: true })
      .eq('organization_id', organizationId)
    if (error) throw new Error(`countOrganizationMembers: ${error.message}`)
    return count ?? 0
  }

  // -------------------------------------------------------------
  // Organization members
  // -------------------------------------------------------------
  async createOrganizationMember(data: Record<string, unknown>): Promise<unknown> {
    const { data: row, error } = await this.db
      .from('organization_members')
      .insert({
        organization_id: data.organizationId,
        clerk_user_id: data.clerkUserId,
        email: data.email,
        name: data.name ?? null,
        role: data.role,
        status: data.status ?? 'invited',
        must_reset_password: data.mustResetPassword ?? true,
        invited_by: data.invitedBy ?? null,
      })
      .select()
      .single()
    if (error) throw new Error(`createOrganizationMember: ${error.message}`)
    return rowToApi(row)
  }

  async getOrganizationMemberByClerkId(clerkUserId: string): Promise<unknown | null> {
    const { data, error } = await this.db
      .from('organization_members')
      .select('*')
      .eq('clerk_user_id', clerkUserId)
      .maybeSingle()
    if (error) throw new Error(`getOrganizationMemberByClerkId: ${error.message}`)
    return data ? rowToApi(data) : null
  }

  async getOrganizationMemberById(id: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data, error } = await this.db
      .from('organization_members')
      .select('*')
      .eq('id', id)
      .maybeSingle()
    if (error) throw new Error(`getOrganizationMemberById: ${error.message}`)
    return data ? rowToApi(data) : null
  }

  async listOrganizationMembers(organizationId: string): Promise<unknown[]> {
    const { data, error } = await this.db
      .from('organization_members')
      .select('*')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
    if (error) throw new Error(`listOrganizationMembers: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  async updateOrganizationMember(id: string, data: Record<string, unknown>): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const payload: Row = {}
    if (data.role !== undefined) payload.role = data.role
    if (data.status !== undefined) payload.status = data.status
    if (data.mustResetPassword !== undefined) payload.must_reset_password = data.mustResetPassword
    if (data.activatedAt !== undefined) payload.activated_at = data.activatedAt
    if (data.invitedAt !== undefined) payload.invited_at = data.invitedAt
    if (data.name !== undefined) payload.name = data.name
    if (data.specialization !== undefined) payload.specialization = data.specialization
    payload.updated_at = new Date().toISOString()
    const { data: row, error } = await this.db
      .from('organization_members')
      .update(payload)
      .eq('id', id)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateOrganizationMember: ${error.message}`)
    return row ? rowToApi(row) : null
  }

  // -------------------------------------------------------------
  // Health record events (longitudinal patient timeline)
  // -------------------------------------------------------------
  async createHealthRecordEvent(data: Record<string, unknown>): Promise<Record<string, unknown>> {
    const orgId = requireOrganizationId(data.organizationId as string | undefined)
    const { data: row, error } = await this.db
      .from('health_record_events')
      .insert({
        patient_id: data.patientId,
        organization_id: orgId,
        event_type: data.eventType,
        summary: data.summary,
        clinical_data: data.clinicalData ?? {},
        case_id: data.caseId && UUID_RE.test(String(data.caseId)) ? data.caseId : null,
        voice_session_id:
          data.voiceSessionId && UUID_RE.test(String(data.voiceSessionId))
            ? data.voiceSessionId
            : null,
        recorded_by: data.recordedBy ?? 'system',
      })
      .select()
      .single()
    if (error) throw new Error(`createHealthRecordEvent: ${error.message}`)
    return rowToApi(row)
  }

  async markHealthRecordEventIndexed(id: string): Promise<void> {
    if (!UUID_RE.test(id)) return
    const { error } = await this.db
      .from('health_record_events')
      .update({ is_pinecone_indexed: true })
      .eq('id', id)
    if (error) throw new Error(`markHealthRecordEventIndexed: ${error.message}`)
  }

  async listHealthRecordEvents(filters: {
    patientId: string
    organizationId?: string
    eventTypes?: string[]
    limit?: number
    offset?: number
  }): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters.organizationId)
    const limit = filters.limit ?? 50
    const offset = filters.offset ?? 0
    let query = this.db
      .from('health_record_events')
      .select('*')
      .eq('organization_id', orgId)
      .eq('patient_id', filters.patientId)
    if (filters.eventTypes && filters.eventTypes.length > 0) {
      query = query.in('event_type', filters.eventTypes)
    }
    const { data, error } = await query
      .order('recorded_at', { ascending: false })
      .range(offset, offset + limit - 1)
    if (error) throw new Error(`listHealthRecordEvents: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  // -------------------------------------------------------------
  // Reception queue (live intake dashboard)
  // -------------------------------------------------------------
  private receptionRowToApi(row: Row): Row {
    return rowToApi(row)
  }

  async upsertReceptionQueueBySession(data: Record<string, unknown>): Promise<unknown> {
    const orgId = requireOrganizationId(data.organizationId as string | undefined)
    const payload: Row = {
      voice_session_id: data.voiceSessionId,
      organization_id: orgId,
    }
    if (data.patientId !== undefined) {
      payload.patient_id =
        data.patientId && UUID_RE.test(String(data.patientId)) ? data.patientId : null
    }
    if (data.patientName !== undefined) payload.patient_name = data.patientName
    if (data.chiefComplaint !== undefined) payload.chief_complaint = data.chiefComplaint
    if (data.urgencyLevel !== undefined) payload.urgency_level = data.urgencyLevel
    if (data.urgencyReason !== undefined) payload.urgency_reason = data.urgencyReason
    if (data.liveTranscript !== undefined) payload.live_transcript = data.liveTranscript
    if (data.suggestedDoctors !== undefined) payload.suggested_doctors = data.suggestedDoctors
    if (data.extractedSymptoms !== undefined) payload.extracted_symptoms = data.extractedSymptoms
    if (data.extractedMedications !== undefined)
      payload.extracted_medications = data.extractedMedications
    if (data.status !== undefined) payload.status = data.status
    if (data.callEndedAt !== undefined) payload.call_ended_at = data.callEndedAt
    const { data: row, error } = await this.db
      .from('reception_queue')
      .upsert(payload, { onConflict: 'voice_session_id' })
      .select()
      .single()
    if (error) throw new Error(`upsertReceptionQueueBySession: ${error.message}`)
    return this.receptionRowToApi(row)
  }

  async updateReceptionQueueBySession(
    voiceSessionId: string,
    data: Record<string, unknown>
  ): Promise<unknown | null> {
    if (!UUID_RE.test(voiceSessionId)) return null
    const patch: Row = {}
    if (data.status !== undefined) patch.status = data.status
    if (data.callEndedAt !== undefined) patch.call_ended_at = data.callEndedAt
    if (data.liveTranscript !== undefined) patch.live_transcript = data.liveTranscript
    if (data.chiefComplaint !== undefined) patch.chief_complaint = data.chiefComplaint
    if (data.extractedSymptoms !== undefined) patch.extracted_symptoms = data.extractedSymptoms
    if (data.extractedMedications !== undefined)
      patch.extracted_medications = data.extractedMedications
    if (data.suggestedDoctors !== undefined) patch.suggested_doctors = data.suggestedDoctors
    if (data.urgencyLevel !== undefined) patch.urgency_level = data.urgencyLevel
    if (data.urgencyReason !== undefined) patch.urgency_reason = data.urgencyReason
    if (data.patientId !== undefined) patch.patient_id = data.patientId
    if (data.patientName !== undefined) patch.patient_name = data.patientName
    const { data: row, error } = await this.db
      .from('reception_queue')
      .update(patch)
      .eq('voice_session_id', voiceSessionId)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateReceptionQueueBySession: ${error.message}`)
    return row ? this.receptionRowToApi(row) : null
  }

  async updateReceptionQueueById(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null> {
    const orgId = requireOrganizationId(organizationId)
    if (!UUID_RE.test(id)) return null
    const patch: Row = {}
    if (data.status !== undefined) patch.status = data.status
    if (data.urgencyLevel !== undefined) patch.urgency_level = data.urgencyLevel
    if (data.urgencyReason !== undefined) patch.urgency_reason = data.urgencyReason
    if (data.assignedToDoctorId !== undefined) patch.assigned_to_doctor_id = data.assignedToDoctorId
    if (data.callEndedAt !== undefined) patch.call_ended_at = data.callEndedAt
    const { data: row, error } = await this.db
      .from('reception_queue')
      .update(patch)
      .eq('id', id)
      .eq('organization_id', orgId)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateReceptionQueueById: ${error.message}`)
    return row ? this.receptionRowToApi(row) : null
  }

  async listReceptionQueue(filters: {
    organizationId?: string
    statuses?: string[]
    date?: string
    limit?: number
    offset?: number
  }): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters.organizationId)
    const limit = filters.limit ?? 50
    const offset = filters.offset ?? 0
    let query = this.db.from('reception_queue').select('*').eq('organization_id', orgId)
    if (filters.statuses && filters.statuses.length > 0) {
      query = query.in('status', filters.statuses)
    }
    if (filters.date) {
      const dayStart = `${filters.date}T00:00:00.000Z`
      const dayEnd = `${filters.date}T23:59:59.999Z`
      query = query.gte('call_started_at', dayStart).lte('call_started_at', dayEnd)
    }
    const { data, error } = await query
      .order('call_started_at', { ascending: false })
      .range(offset, offset + limit - 1)
    if (error) throw new Error(`listReceptionQueue: ${error.message}`)
    return (data ?? []).map((row) => this.receptionRowToApi(row))
  }

  async getReceptionQueueById(id: string, organizationId?: string): Promise<unknown | null> {
    const orgId = requireOrganizationId(organizationId)
    if (!UUID_RE.test(id)) return null
    const { data, error } = await this.db
      .from('reception_queue')
      .select('*')
      .eq('id', id)
      .eq('organization_id', orgId)
      .maybeSingle()
    if (error) throw new Error(`getReceptionQueueById: ${error.message}`)
    return data ? this.receptionRowToApi(data) : null
  }

  // -------------------------------------------------------------
  // Platform audit log
  // -------------------------------------------------------------
  async writePlatformAudit(entry: {
    actorClerkId: string
    actionType: string
    targetOrganizationId?: string
    description?: string
    metadata?: Record<string, unknown>
  }): Promise<Record<string, unknown>> {
    const { data: row, error } = await this.db
      .from('platform_audit_log')
      .insert({
        actor_clerk_id: entry.actorClerkId,
        action_type: entry.actionType,
        target_organization_id: entry.targetOrganizationId ?? null,
        description: entry.description ?? null,
        metadata: entry.metadata ?? {},
      })
      .select()
      .single()
    if (error) throw new Error(`writePlatformAudit: ${error.message}`)
    return rowToApi(row)
  }

  async listPlatformAudit(filters?: { limit?: number; offset?: number }): Promise<unknown[]> {
    const limit = filters?.limit ?? 100
    const offset = filters?.offset ?? 0
    const { data, error } = await this.db
      .from('platform_audit_log')
      .select('*')
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1)
    if (error) throw new Error(`listPlatformAudit: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  // -------------------------------------------------------------
  // Voice sessions
  // -------------------------------------------------------------
  async createVoiceSession(data: Record<string, unknown>): Promise<unknown> {
    const { data: row, error } = await this.db
      .from('voice_sessions')
      .insert({
        access_token: data.accessToken,
        persona: data.persona,
        channel: data.channel,
        organization_id: data.organizationId ?? null,
        patient_id: data.patientId ?? null,
        case_id: data.caseId ?? null,
        transcript: data.transcript ?? [],
        draft_notes: data.draftNotes ?? null,
        structured_intake: data.structuredIntake ?? null,
        metadata: data.metadata ?? {},
        status: data.status ?? 'in_progress',
        escalation_reason: data.escalationReason ?? null,
        started_at: data.startedAt ?? new Date().toISOString(),
        ended_at: data.endedAt ?? null,
      })
      .select()
      .single()
    if (error) throw new Error(`createVoiceSession: ${error.message}`)
    return rowToApi(row)
  }

  async updateVoiceSession(id: string, data: Record<string, unknown>): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const patch: Row = {}
    if (data.transcript !== undefined) patch.transcript = data.transcript
    if (data.draftNotes !== undefined) patch.draft_notes = data.draftNotes
    if (data.structuredIntake !== undefined) patch.structured_intake = data.structuredIntake
    if (data.metadata !== undefined) patch.metadata = data.metadata
    if (data.status !== undefined) patch.status = data.status
    if (data.escalationReason !== undefined) patch.escalation_reason = data.escalationReason
    if (data.caseId !== undefined) patch.case_id = data.caseId
    if (data.endedAt !== undefined) patch.ended_at = data.endedAt
    if (data.conversationSummary !== undefined) patch.conversation_summary = data.conversationSummary
    if (data.extractedClinicalData !== undefined)
      patch.extracted_clinical_data = data.extractedClinicalData
    if (data.healthRecordEventId !== undefined)
      patch.health_record_event_id = data.healthRecordEventId
    const { data: row, error } = await this.db
      .from('voice_sessions')
      .update(patch)
      .eq('id', id)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateVoiceSession: ${error.message}`)
    return row ? rowToApi(row) : null
  }

  async getVoiceSessionById(id: string, organizationId?: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    let query = this.db.from('voice_sessions').select('*').eq('id', id)
    query = scopeToOrganization(query, organizationId)
    const { data, error } = await query.maybeSingle()
    if (error) throw new Error(`getVoiceSessionById: ${error.message}`)
    return data ? rowToApi(data) : null
  }

  async getVoiceSessionByIdSystem(id: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data, error } = await this.db
      .from('voice_sessions')
      .select('*')
      .eq('id', id)
      .maybeSingle()
    if (error) throw new Error(`getVoiceSessionByIdSystem: ${error.message}`)
    return data ? rowToApi(data) : null
  }

  async getVoiceSessionByUltravoxCallId(callId: string): Promise<unknown | null> {
    if (!callId) return null
    const { data, error } = await this.db
      .from('voice_sessions')
      .select('*')
      .eq('metadata->>ultravoxCallId', callId)
      .maybeSingle()
    if (error) throw new Error(`getVoiceSessionByUltravoxCallId: ${error.message}`)
    return data ? rowToApi(data) : null
  }

  async getVoiceSessionByToken(token: string): Promise<unknown | null> {
    const { data, error } = await this.db
      .from('voice_sessions')
      .select('*')
      .eq('access_token', token)
      .maybeSingle()
    if (error) throw new Error(`getVoiceSessionByToken: ${error.message}`)
    return data ? rowToApi(data) : null
  }

  async listVoiceSessions(filters?: {
    organizationId?: string
    persona?: string
    status?: string
    limit?: number
  }): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters?.organizationId)
    let query = this.db.from('voice_sessions').select('*').eq('organization_id', orgId)
    if (filters?.persona) query = query.eq('persona', filters.persona)
    if (filters?.status) query = query.eq('status', filters.status)
    const limit = filters?.limit ?? 50
    const { data, error } = await query.order('started_at', { ascending: false }).limit(limit)
    if (error) throw new Error(`listVoiceSessions: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  // -------------------------------------------------------------
  // Vault / memory
  // -------------------------------------------------------------
  async createDocumentEmbedding(data: Record<string, unknown>): Promise<unknown> {
    const { data: row, error } = await this.db
      .from('document_embeddings')
      .insert({
        uploaded_document_id: data.uploadedDocumentId,
        organization_id: data.organizationId,
        patient_id: data.patientId ?? null,
        case_id: data.caseId ?? null,
        chunk_index: data.chunkIndex,
        chunk_text: data.chunkText,
        pinecone_vector_id: data.pineconeVectorId,
        embedding_model: data.embeddingModel,
        embedding_status: data.embeddingStatus ?? 'indexed',
      })
      .select()
      .single()
    if (error) throw new Error(`createDocumentEmbedding: ${error.message}`)
    return rowToApi(row)
  }

  async listDocumentEmbeddings(filters?: {
    patientId?: string
    organizationId?: string
    uploadedDocumentId?: string
  }): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters?.organizationId)
    let query = this.db.from('document_embeddings').select('*').eq('organization_id', orgId)
    if (filters?.patientId && UUID_RE.test(filters.patientId)) {
      query = query.eq('patient_id', filters.patientId)
    }
    if (filters?.uploadedDocumentId) {
      query = query.eq('uploaded_document_id', filters.uploadedDocumentId)
    }
    const { data, error } = await query.order('created_at', { ascending: false })
    if (error) throw new Error(`listDocumentEmbeddings: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  async createPatientConversationMemory(data: Record<string, unknown>): Promise<unknown> {
    const { data: row, error } = await this.db
      .from('patient_conversation_memory')
      .insert({
        id: data.id,
        patient_id: data.patientId,
        organization_id: data.organizationId,
        source_session_id: data.sourceSessionId ?? null,
        summary_text: data.summaryText,
        key_facts: data.keyFacts ?? {},
        pinecone_vector_id: data.pineconeVectorId ?? null,
      })
      .select()
      .single()
    if (error) throw new Error(`createPatientConversationMemory: ${error.message}`)
    return rowToApi(row)
  }

  async listPatientConversationMemory(filters?: {
    patientId?: string
    organizationId?: string
    sourceSessionId?: string
    limit?: number
  }): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters?.organizationId)
    let query = this.db.from('patient_conversation_memory').select('*').eq('organization_id', orgId)
    if (filters?.patientId && UUID_RE.test(filters.patientId)) {
      query = query.eq('patient_id', filters.patientId)
    }
    if (filters?.sourceSessionId && UUID_RE.test(filters.sourceSessionId)) {
      query = query.eq('source_session_id', filters.sourceSessionId)
    }
    const limit = filters?.limit ?? 20
    const { data, error } = await query.order('created_at', { ascending: false }).limit(limit)
    if (error) throw new Error(`listPatientConversationMemory: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  // ── Voice agent capability tables (migration 017) ──────────

  async createLabOrder(data: Record<string, unknown>): Promise<unknown> {
    requireOrganizationId(data.organizationId as string | undefined)
    const { data: row, error } = await this.db
      .from('lab_orders')
      .insert(apiToRow(data, LAB_ORDER_COLUMNS))
      .select()
      .single()
    if (error) throw new Error(`createLabOrder: ${error.message}`)
    return rowToApi(row)
  }

  async listLabOrders(filters: {
    caseId?: string
    organizationId?: string
    status?: string
    limit?: number
  }): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters.organizationId)
    let query = this.db.from('lab_orders').select('*').eq('organization_id', orgId)
    if (filters.caseId && UUID_RE.test(filters.caseId)) {
      query = query.eq('case_id', filters.caseId)
    }
    if (filters.status) query = query.eq('status', filters.status)
    const { data, error } = await query
      .order('ordered_at', { ascending: false })
      .limit(filters.limit ?? 50)
    if (error) throw new Error(`listLabOrders: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  async addToWaitlist(data: Record<string, unknown>): Promise<unknown> {
    requireOrganizationId(data.organizationId as string | undefined)
    const { data: row, error } = await this.db
      .from('appointment_waitlist')
      .insert(apiToRow(data, WAITLIST_COLUMNS))
      .select()
      .single()
    if (error) throw new Error(`addToWaitlist: ${error.message}`)
    return rowToApi(row)
  }

  async listWaitlist(filters: {
    organizationId?: string
    specialty?: string
    status?: string
    limit?: number
  }): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters.organizationId)
    let query = this.db.from('appointment_waitlist').select('*').eq('organization_id', orgId)
    if (filters.specialty) query = query.eq('specialty', filters.specialty)
    if (filters.status) query = query.eq('status', filters.status)
    const { data, error } = await query
      .order('added_at', { ascending: true })
      .limit(filters.limit ?? 50)
    if (error) throw new Error(`listWaitlist: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  async updateWaitlistEntry(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null> {
    const orgId = requireOrganizationId(organizationId)
    const { data: row, error } = await this.db
      .from('appointment_waitlist')
      .update(apiToRow(data, WAITLIST_COLUMNS))
      .eq('id', id)
      .eq('organization_id', orgId)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateWaitlistEntry: ${error.message}`)
    return row ? rowToApi(row) : null
  }

  async createPatientFeedback(data: Record<string, unknown>): Promise<unknown> {
    requireOrganizationId(data.organizationId as string | undefined)
    const { data: row, error } = await this.db
      .from('patient_feedback')
      .insert(apiToRow(data, PATIENT_FEEDBACK_COLUMNS))
      .select()
      .single()
    if (error) throw new Error(`createPatientFeedback: ${error.message}`)
    return rowToApi(row)
  }

  async createClinicalScore(data: Record<string, unknown>): Promise<unknown> {
    requireOrganizationId(data.organizationId as string | undefined)
    const { data: row, error } = await this.db
      .from('clinical_scores')
      .insert(apiToRow(data, CLINICAL_SCORE_COLUMNS))
      .select()
      .single()
    if (error) throw new Error(`createClinicalScore: ${error.message}`)
    return rowToApi(row)
  }

  async listClinicalScores(filters: {
    caseId?: string
    organizationId?: string
    limit?: number
  }): Promise<unknown[]> {
    const orgId = requireOrganizationId(filters.organizationId)
    let query = this.db.from('clinical_scores').select('*').eq('organization_id', orgId)
    if (filters.caseId && UUID_RE.test(filters.caseId)) {
      query = query.eq('case_id', filters.caseId)
    }
    const { data, error } = await query
      .order('calculated_at', { ascending: false })
      .limit(filters.limit ?? 50)
    if (error) throw new Error(`listClinicalScores: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  async listSoapTemplates(filters?: {
    organizationId?: string
    templateName?: string
  }): Promise<unknown[]> {
    // System templates have a null organization_id and are visible to all orgs.
    let query = this.db.from('soap_templates').select('*')
    if (filters?.organizationId) {
      query = query.or(
        `organization_id.eq.${filters.organizationId},is_system_template.eq.true`
      )
    }
    if (filters?.templateName) query = query.ilike('template_name', `%${filters.templateName}%`)
    const { data, error } = await query.order('template_name', { ascending: true }).limit(100)
    if (error) throw new Error(`listSoapTemplates: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }
}
