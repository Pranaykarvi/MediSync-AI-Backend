import { isSupabaseConfigured } from '../config/supabase'
import { logger } from '../lib/logger'
import { SupabaseRepository } from './supabaseRepository'

export interface PaginationOptions {
  limit?: number
  offset?: number
}

export interface PatientFilters {
  search?: string
  district?: string
  state?: string
  tier?: string
  organizationId?: string
}

export interface CaseFilters {
  status?: string
  triageLevel?: string
  department?: string
  pipelineStatus?: string
  search?: string
  organizationId?: string
}

export interface AlertFilters {
  severity?: string
  status?: string
  type?: string
  caseId?: string
  patientId?: string
  organizationId?: string
}

export interface AuditFilters {
  actorId?: string
  actionType?: string
  entityId?: string
  entityType?: string
  limit?: number
  offset?: number
}

export interface AuditEntryInput {
  actor?: string
  actorId?: string
  actorName?: string
  actionType: string
  resource?: string | string[]
  entityType?: string
  entityId?: string | string[]
  details?: string | string[]
  description?: string | string[]
  metadata?: Record<string, unknown>
}

export interface PipelineJob {
  status: string
  startedAt: string
  completedAt?: string
  error?: string
}

export interface AnalyticsData {
  accuracy: unknown[]
  calibration: unknown[]
  agentDisagreement: unknown[]
  caseVolume: unknown[]
  conditions: unknown[]
  summary: unknown
}

export interface CommunityHealthData {
  patients: unknown[]
  homeVisits: unknown[]
  referrals: unknown[]
}

export interface IRepository {
  isPersistent(): boolean

  // Patients
  listPatients(filters?: PatientFilters): Promise<unknown[]>
  getPatientById(id: string): Promise<unknown | null>
  getPatientByAbhaId(abhaId: string): Promise<unknown | null>
  createPatient(data: Record<string, unknown>): Promise<unknown>
  updatePatient(id: string, data: Record<string, unknown>): Promise<unknown | null>

  // Cases
  listCaseListItems(filters?: CaseFilters): Promise<unknown[]>
  listCases(): Promise<unknown[]>
  getCaseById(id: string): Promise<unknown | null>
  createCase(data: Record<string, unknown>, listItem: Record<string, unknown>): Promise<unknown>
  updateCase(id: string, data: Record<string, unknown>): Promise<unknown | null>

  // Alerts
  listAlerts(filters?: AlertFilters): Promise<unknown[]>
  getAlertById(id: string): Promise<unknown | null>
  createAlert(data: Record<string, unknown>): Promise<unknown>
  updateAlert(id: string, data: Record<string, unknown>): Promise<unknown | null>

  // Prescriptions
  listPrescriptions(): Promise<unknown[]>
  getPrescriptionById(id: string): Promise<unknown | null>
  createPrescription(data: Record<string, unknown>): Promise<unknown>
  updatePrescription(id: string, data: Record<string, unknown>): Promise<unknown | null>

  // Telemedicine
  listTelemedicineSessions(): Promise<unknown[]>
  getTelemedicineSessionById(id: string): Promise<unknown | null>
  createTelemedicineSession(data: Record<string, unknown>): Promise<unknown>
  updateTelemedicineSession(id: string, data: Record<string, unknown>): Promise<unknown | null>

  // Operations
  listBeds(): Promise<unknown[]>
  listOtSchedule(): Promise<unknown[]>
  listPharmacyInventory(): Promise<unknown[]>

  // Analytics
  getAnalytics(): Promise<AnalyticsData>

  // Users
  listUsers(): Promise<unknown[]>
  getUserById(id: string): Promise<unknown | null>
  updateUser(id: string, data: Record<string, unknown>): Promise<unknown | null>

  // Audit
  listAudit(filters?: AuditFilters): Promise<unknown[]>
  writeAudit(entry: AuditEntryInput): Promise<Record<string, unknown>>

  // Research
  listResearchExports(): Promise<unknown[]>
  createResearchExport(data: Record<string, unknown>): Promise<unknown>

  // Community health
  getCommunityHealth(): Promise<CommunityHealthData>
  createCommunityVisit(data: Record<string, unknown>): Promise<unknown>
  createCommunityReferral(data: Record<string, unknown>): Promise<unknown>
  updateCommunityHealthReferral(
    id: string,
    data: Record<string, unknown>
  ): Promise<unknown | null>

  // Pipeline
  getPipelineJob(caseId: string): Promise<PipelineJob | null>
  setPipelineJob(caseId: string, job: PipelineJob): Promise<void>
  failStaleRunningPipelines(timeoutMs: number): Promise<number>
}

function createRepository(): IRepository {
  if (!isSupabaseConfigured) {
    logger.error(
      'FATAL: Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env. ' +
        'Run the SQL files in migrations/ on your Supabase project first (see migrations/README.md).'
    )
    // eslint-disable-next-line no-console
    console.error(
      '\n[MediSync] Supabase is required. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env,\n' +
        'and run the SQL files in migrations/ on your Supabase project (see migrations/README.md).\n'
    )
    process.exit(1)
  }
  return new SupabaseRepository()
}

export const repository: IRepository = createRepository()
