import type { SupabaseClient } from '@supabase/supabase-js'
import { getSupabase } from '../config/supabase'
import { logger } from '../lib/logger'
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

const RESEARCH_EXPORT_COLUMNS = [
  'requested_by', 'date_from', 'date_to', 'conditions', 'districts',
  'fields_included', 'export_format', 'record_count', 'status',
  'download_url', 'expires_at', 'error_message', 'organization_id',
] as const

const USER_COLUMNS = [
  'clerk_user_id', 'email', 'name', 'role', 'specialty',
  'organization_id', 'is_active',
] as const

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
    let query = this.db.from('patients').select('*, cases(count)')
    if (filters?.organizationId) query = query.eq('organization_id', filters.organizationId)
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

  async getPatientById(id: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data, error } = await this.db
      .from('patients')
      .select('*, cases(count)')
      .eq('id', id)
      .maybeSingle()
    if (error) throw new Error(`getPatientById: ${error.message}`)
    return data ? patientRowToApi(data) : null
  }

  async getPatientByAbhaId(abhaId: string): Promise<unknown | null> {
    const { data, error } = await this.db
      .from('patients')
      .select('*, cases(count)')
      .eq('abha_id', abhaId)
      .maybeSingle()
    if (error) throw new Error(`getPatientByAbhaId: ${error.message}`)
    return data ? patientRowToApi(data) : null
  }

  async createPatient(data: Record<string, unknown>): Promise<unknown> {
    const { data: row, error } = await this.db
      .from('patients')
      .insert(patientApiToRow(data))
      .select()
      .single()
    if (error) throw new Error(`createPatient: ${error.message}`)
    return patientRowToApi(row)
  }

  async updatePatient(id: string, data: Record<string, unknown>): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data: row, error } = await this.db
      .from('patients')
      .update(patientApiToRow(data))
      .eq('id', id)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updatePatient: ${error.message}`)
    return row ? patientRowToApi(row) : null
  }

  // -------------------------------------------------------------
  // Cases
  // -------------------------------------------------------------
  async listCaseListItems(filters?: CaseFilters): Promise<unknown[]> {
    let query = this.db.from('cases').select(CASE_LIST_SELECT)
    if (filters?.organizationId) query = query.eq('organization_id', filters.organizationId)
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

  async listCases(): Promise<unknown[]> {
    const { data, error } = await this.db
      .from('cases')
      .select('*')
      .order('updated_at', { ascending: false })
    if (error) throw new Error(`listCases: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  async getCaseById(id: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data, error } = await this.db.from('cases').select('*').eq('id', id).maybeSingle()
    if (error) throw new Error(`getCaseById: ${error.message}`)
    return data ? rowToApi(data) : null
  }

  async createCase(
    data: Record<string, unknown>,
    _listItem: Record<string, unknown>
  ): Promise<unknown> {
    const { data: row, error } = await this.db
      .from('cases')
      .insert(apiToRow(data, CASE_COLUMNS))
      .select()
      .single()
    if (error) throw new Error(`createCase: ${error.message}`)
    return rowToApi(row)
  }

  async updateCase(id: string, data: Record<string, unknown>): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data: row, error } = await this.db
      .from('cases')
      .update(apiToRow(data, CASE_COLUMNS))
      .eq('id', id)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateCase: ${error.message}`)
    return row ? rowToApi(row) : null
  }

  // -------------------------------------------------------------
  // Alerts
  // -------------------------------------------------------------
  async listAlerts(filters?: AlertFilters): Promise<unknown[]> {
    let query = this.db.from('alerts').select('*')
    if (filters?.organizationId) query = query.eq('organization_id', filters.organizationId)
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

  async getAlertById(id: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data, error } = await this.db.from('alerts').select('*').eq('id', id).maybeSingle()
    if (error) throw new Error(`getAlertById: ${error.message}`)
    return data ? rowToApi(data) : null
  }

  async createAlert(data: Record<string, unknown>): Promise<unknown> {
    const { data: row, error } = await this.db
      .from('alerts')
      .insert(apiToRow(data, ALERT_COLUMNS))
      .select()
      .single()
    if (error) throw new Error(`createAlert: ${error.message}`)
    return rowToApi(row)
  }

  async updateAlert(id: string, data: Record<string, unknown>): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data: row, error } = await this.db
      .from('alerts')
      .update(apiToRow(data, ALERT_COLUMNS))
      .eq('id', id)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateAlert: ${error.message}`)
    return row ? rowToApi(row) : null
  }

  // -------------------------------------------------------------
  // Prescriptions
  // -------------------------------------------------------------
  async listPrescriptions(): Promise<unknown[]> {
    const { data, error } = await this.db
      .from('prescriptions')
      .select('*')
      .order('issued_at', { ascending: false })
    if (error) throw new Error(`listPrescriptions: ${error.message}`)
    return (data ?? []).map((row) => ({ ...rowToApi(row), diagnosisIcdCode: row.diagnosis_icd }))
  }

  async getPrescriptionById(id: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data, error } = await this.db
      .from('prescriptions')
      .select('*')
      .eq('id', id)
      .maybeSingle()
    if (error) throw new Error(`getPrescriptionById: ${error.message}`)
    return data ? { ...rowToApi(data), diagnosisIcdCode: data.diagnosis_icd } : null
  }

  async createPrescription(data: Record<string, unknown>): Promise<unknown> {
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

  async updatePrescription(id: string, data: Record<string, unknown>): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data: row, error } = await this.db
      .from('prescriptions')
      .update(apiToRow(data, PRESCRIPTION_COLUMNS))
      .eq('id', id)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updatePrescription: ${error.message}`)
    return row ? { ...rowToApi(row), diagnosisIcdCode: row.diagnosis_icd } : null
  }

  // -------------------------------------------------------------
  // Telemedicine
  // -------------------------------------------------------------
  async listTelemedicineSessions(): Promise<unknown[]> {
    const { data, error } = await this.db
      .from('telemedicine_sessions')
      .select('*')
      .order('scheduled_at', { ascending: true })
    if (error) throw new Error(`listTelemedicineSessions: ${error.message}`)
    return (data ?? []).map((row) => ({ ...rowToApi(row), duration: row.duration_min }))
  }

  async getTelemedicineSessionById(id: string): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const { data, error } = await this.db
      .from('telemedicine_sessions')
      .select('*')
      .eq('id', id)
      .maybeSingle()
    if (error) throw new Error(`getTelemedicineSessionById: ${error.message}`)
    return data ? { ...rowToApi(data), duration: data.duration_min } : null
  }

  async createTelemedicineSession(data: Record<string, unknown>): Promise<unknown> {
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
    data: Record<string, unknown>
  ): Promise<unknown | null> {
    if (!UUID_RE.test(id)) return null
    const payload: Row = { ...data }
    if (payload.duration !== undefined) payload.durationMin = payload.duration
    const { data: row, error } = await this.db
      .from('telemedicine_sessions')
      .update(apiToRow(payload, TELEMEDICINE_COLUMNS))
      .eq('id', id)
      .select()
      .maybeSingle()
    if (error) throw new Error(`updateTelemedicineSession: ${error.message}`)
    return row ? { ...rowToApi(row), duration: row.duration_min } : null
  }

  // -------------------------------------------------------------
  // Operations
  // -------------------------------------------------------------
  async listBeds(): Promise<unknown[]> {
    const { data, error } = await this.db.from('beds').select('*').order('bed_number')
    if (error) throw new Error(`listBeds: ${error.message}`)
    return (data ?? []).map((row) => ({
      wardName: row.ward,
      bedNumber: row.bed_number,
      patientName: row.patient_name ?? undefined,
      admittedAt: row.admitted_at ?? undefined,
      riskScore: row.risk_score != null ? Number(row.risk_score) : undefined,
      isOccupied: row.status === 'occupied',
    }))
  }

  async listOtSchedule(): Promise<unknown[]> {
    const { data, error } = await this.db
      .from('ot_schedule')
      .select('*')
      .order('scheduled_start')
    if (error) throw new Error(`listOtSchedule: ${error.message}`)
    return (data ?? []).map((row) => ({
      id: row.id,
      patientName: row.patient_name,
      procedure: row.procedure_name,
      scheduledAt: row.scheduled_start,
      surgeon: row.surgeon_name,
      status: row.status,
    }))
  }

  async listPharmacyInventory(): Promise<unknown[]> {
    const { data, error } = await this.db.from('pharmacy_inventory').select('*').order('drug_name')
    if (error) throw new Error(`listPharmacyInventory: ${error.message}`)
    return (data ?? []).map((row) => ({
      drugName: row.drug_name,
      stock: row.stock_units,
      minStock: row.min_threshold,
      isLowStock: Number(row.stock_units) < Number(row.min_threshold),
    }))
  }

  // -------------------------------------------------------------
  // Analytics (live SQL aggregates via RPC — see migration 006)
  // -------------------------------------------------------------
  async getAnalytics(): Promise<AnalyticsData> {
    const [summary, accuracy, calibration, disagreement, volume, conditions] = await Promise.all([
      this.rpc('analytics_summary'),
      this.rpc('diagnostic_accuracy_daily', { days: 30 }),
      this.rpc('confidence_calibration'),
      this.rpc('agent_disagreement_by_department'),
      this.rpc('case_volume_daily', { days: 30 }),
      this.rpc('top_conditions', { max_rows: 10 }),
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

  async listUsers(): Promise<unknown[]> {
    const { data, error } = await this.db.from('users').select('*').order('created_at')
    if (error) throw new Error(`listUsers: ${error.message}`)
    return (data ?? []).map((row) => this.userRowToApi(row))
  }

  async getUserById(id: string): Promise<unknown | null> {
    let query = this.db.from('users').select('*')
    query = UUID_RE.test(id)
      ? query.or(`id.eq.${id},clerk_user_id.eq.${id}`)
      : query.eq('clerk_user_id', id)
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
    const limit = filters?.limit ?? 100
    const offset = filters?.offset ?? 0
    let query = this.db.from('audit_log').select('*')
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
      })
      .select()
      .single()
    if (error) throw new Error(`writeAudit: ${error.message}`)
    return this.auditRowToApi(row)
  }

  // -------------------------------------------------------------
  // Research exports
  // -------------------------------------------------------------
  async listResearchExports(): Promise<unknown[]> {
    const { data, error } = await this.db
      .from('research_exports')
      .select('*')
      .order('created_at', { ascending: false })
    if (error) throw new Error(`listResearchExports: ${error.message}`)
    return (data ?? []).map(rowToApi)
  }

  async createResearchExport(data: Record<string, unknown>): Promise<unknown> {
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
  async getCommunityHealth(): Promise<CommunityHealthData> {
    const [patients, visits, referrals] = await Promise.all([
      this.db.from('community_patients').select('*').order('name'),
      this.db
        .from('community_health_visits')
        .select('*')
        .order('scheduled_at', { ascending: true }),
      this.db
        .from('community_health_referrals')
        .select('*')
        .order('referred_at', { ascending: false }),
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
    const { data: row, error } = await this.db
      .from('community_health_visits')
      .insert({
        patient_id: String(data.patientId ?? ''),
        patient_name: String(data.patientName ?? ''),
        purpose: String(data.purpose ?? 'Visit'),
        status: String(data.status ?? 'scheduled'),
        scheduled_at: String(data.scheduledAt ?? new Date().toISOString()),
      })
      .select()
      .single()
    if (error) throw new Error(`createCommunityVisit: ${error.message}`)
    return rowToApi(row)
  }

  async createCommunityReferral(data: Record<string, unknown>): Promise<unknown> {
    const { data: row, error } = await this.db
      .from('community_health_referrals')
      .insert({
        patient_id: String(data.patientId ?? ''),
        patient_name: String(data.patientName ?? ''),
        facility: String(data.facility ?? ''),
        reason: String(data.reason ?? ''),
        status: String(data.status ?? 'pending'),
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
}
