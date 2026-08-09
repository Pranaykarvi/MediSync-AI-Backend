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
  doctorId?: string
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
  organizationId?: string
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
  organizationId?: string
}

export interface PipelineJob {
  status: string
  startedAt: string
  completedAt?: string
  error?: string
}

export interface PipelineRun {
  id: string
  caseId: string
  orchestratorVersion: string
  pipelineMode: string
  status: 'running' | 'complete' | 'error'
  blackboardTrace?: Record<string, unknown>
  startedAt: string
  completedAt?: string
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
  getPatientById(id: string, organizationId?: string): Promise<unknown | null>
  getPatientByAbhaId(abhaId: string, organizationId?: string): Promise<unknown | null>
  createPatient(data: Record<string, unknown>): Promise<unknown>
  updatePatient(id: string, data: Record<string, unknown>, organizationId?: string): Promise<unknown | null>

  // Cases
  listCaseListItems(filters?: CaseFilters): Promise<unknown[]>
  listCases(filters?: CaseFilters): Promise<unknown[]>
  getCaseById(id: string, organizationId?: string): Promise<unknown | null>
  createCase(data: Record<string, unknown>, listItem: Record<string, unknown>): Promise<unknown>
  updateCase(id: string, data: Record<string, unknown>, organizationId?: string): Promise<unknown | null>

  // Alerts
  listAlerts(filters?: AlertFilters): Promise<unknown[]>
  getAlertById(id: string, organizationId?: string): Promise<unknown | null>
  createAlert(data: Record<string, unknown>): Promise<unknown>
  updateAlert(id: string, data: Record<string, unknown>, organizationId?: string): Promise<unknown | null>

  // Prescriptions
  listPrescriptions(organizationId?: string): Promise<unknown[]>
  getPrescriptionById(id: string, organizationId?: string): Promise<unknown | null>
  createPrescription(data: Record<string, unknown>): Promise<unknown>
  updatePrescription(id: string, data: Record<string, unknown>, organizationId?: string): Promise<unknown | null>

  // Telemedicine
  listTelemedicineSessions(organizationId?: string): Promise<unknown[]>
  getTelemedicineSessionById(id: string, organizationId?: string): Promise<unknown | null>
  createTelemedicineSession(data: Record<string, unknown>): Promise<unknown>
  updateTelemedicineSession(id: string, data: Record<string, unknown>, organizationId?: string): Promise<unknown | null>

  // Operations
  listBeds(organizationId?: string): Promise<unknown[]>
  updateBed(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null>
  listOtSchedule(organizationId?: string): Promise<unknown[]>
  createOtBooking(data: Record<string, unknown>): Promise<unknown>
  updateOtBooking(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null>
  listPharmacyInventory(organizationId?: string): Promise<unknown[]>
  updatePharmacyStock(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null>

  // Analytics
  getAnalytics(organizationId?: string): Promise<AnalyticsData>

  // Users
  listUsers(organizationId?: string): Promise<unknown[]>
  getUserById(id: string, organizationId?: string): Promise<unknown | null>
  updateUser(id: string, data: Record<string, unknown>): Promise<unknown | null>

  // Audit
  listAudit(filters?: AuditFilters): Promise<unknown[]>
  writeAudit(entry: AuditEntryInput): Promise<Record<string, unknown>>

  // Research
  listResearchExports(organizationId?: string): Promise<unknown[]>
  createResearchExport(data: Record<string, unknown>): Promise<unknown>

  // Community health
  getCommunityHealth(organizationId?: string): Promise<CommunityHealthData>
  createCommunityVisit(data: Record<string, unknown>): Promise<unknown>
  updateCommunityVisit(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null>
  createCommunityReferral(data: Record<string, unknown>): Promise<unknown>
  updateCommunityHealthReferral(
    id: string,
    data: Record<string, unknown>
  ): Promise<unknown | null>

  // Pipeline
  getPipelineJob(caseId: string): Promise<PipelineJob | null>
  setPipelineJob(caseId: string, job: PipelineJob): Promise<void>
  failStaleRunningPipelines(timeoutMs: number): Promise<number>
  createPipelineRun(data: Record<string, unknown>): Promise<PipelineRun>
  updatePipelineRun(id: string, data: Record<string, unknown>): Promise<PipelineRun | null>
  getRunningPipelineRunForCase(caseId: string): Promise<PipelineRun | null>

  // Voice sessions
  createVoiceSession(data: Record<string, unknown>): Promise<unknown>
  updateVoiceSession(id: string, data: Record<string, unknown>): Promise<unknown | null>
  getVoiceSessionById(id: string, organizationId?: string): Promise<unknown | null>
  /**
   * System-scope lookup for webhook / safety-pipeline flows where the org is
   * derived FROM the session row itself. The session UUID acts as the
   * capability. Never expose via an authenticated org route — use
   * getVoiceSessionById(id, organizationId) there.
   */
  getVoiceSessionByIdSystem(id: string): Promise<unknown | null>
  /** System-scope lookup by the Ultravox call ID stored in session metadata (webhooks). */
  getVoiceSessionByUltravoxCallId(callId: string): Promise<unknown | null>
  getVoiceSessionByToken(token: string): Promise<unknown | null>
  listVoiceSessions(filters?: {
    organizationId?: string
    persona?: string
    status?: string
    limit?: number
  }): Promise<unknown[]>

  // Vault / memory
  createDocumentEmbedding(data: Record<string, unknown>): Promise<unknown>
  listDocumentEmbeddings(filters?: {
    patientId?: string
    organizationId?: string
    uploadedDocumentId?: string
  }): Promise<unknown[]>
  createPatientConversationMemory(data: Record<string, unknown>): Promise<unknown>
  listPatientConversationMemory(filters?: {
    patientId?: string
    organizationId?: string
    sourceSessionId?: string
    limit?: number
  }): Promise<unknown[]>

  // Onboarding / provisioning
  createDemoRequest(data: Record<string, unknown>): Promise<unknown>
  listDemoRequests(filters?: { status?: string }): Promise<unknown[]>
  getDemoRequestById(id: string): Promise<unknown | null>
  updateDemoRequest(id: string, data: Record<string, unknown>): Promise<unknown | null>

  createOrganization(data: Record<string, unknown>): Promise<unknown>
  listOrganizations(): Promise<unknown[]>
  getOrganizationById(id: string): Promise<unknown | null>
  updateOrganization(id: string, data: Record<string, unknown>): Promise<unknown | null>
  countOrganizationMembers(organizationId: string): Promise<number>

  createOrganizationMember(data: Record<string, unknown>): Promise<unknown>
  getOrganizationMemberByClerkId(clerkUserId: string): Promise<unknown | null>
  getOrganizationMemberById(id: string): Promise<unknown | null>
  listOrganizationMembers(organizationId: string): Promise<unknown[]>
  updateOrganizationMember(id: string, data: Record<string, unknown>): Promise<unknown | null>

  // Health record (longitudinal patient timeline)
  createHealthRecordEvent(data: Record<string, unknown>): Promise<Record<string, unknown>>
  markHealthRecordEventIndexed(id: string): Promise<void>
  listHealthRecordEvents(filters: {
    patientId: string
    organizationId?: string
    eventTypes?: string[]
    limit?: number
    offset?: number
  }): Promise<unknown[]>

  // Reception queue (live intake dashboard)
  upsertReceptionQueueBySession(data: Record<string, unknown>): Promise<unknown>
  updateReceptionQueueBySession(
    voiceSessionId: string,
    data: Record<string, unknown>
  ): Promise<unknown | null>
  updateReceptionQueueById(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null>
  listReceptionQueue(filters: {
    organizationId?: string
    statuses?: string[]
    date?: string
    limit?: number
    offset?: number
  }): Promise<unknown[]>
  getReceptionQueueById(id: string, organizationId?: string): Promise<unknown | null>

  // Voice agent capability tables (migration 017)
  createLabOrder(data: Record<string, unknown>): Promise<unknown>
  listLabOrders(filters: {
    caseId?: string
    organizationId?: string
    status?: string
    limit?: number
  }): Promise<unknown[]>
  addToWaitlist(data: Record<string, unknown>): Promise<unknown>
  listWaitlist(filters: {
    organizationId?: string
    specialty?: string
    status?: string
    limit?: number
  }): Promise<unknown[]>
  updateWaitlistEntry(
    id: string,
    data: Record<string, unknown>,
    organizationId?: string
  ): Promise<unknown | null>
  createPatientFeedback(data: Record<string, unknown>): Promise<unknown>
  createClinicalScore(data: Record<string, unknown>): Promise<unknown>
  listClinicalScores(filters: {
    caseId?: string
    organizationId?: string
    limit?: number
  }): Promise<unknown[]>
  listSoapTemplates(filters?: {
    organizationId?: string
    templateName?: string
  }): Promise<unknown[]>

  writePlatformAudit(entry: {
    actorClerkId: string
    actionType: string
    targetOrganizationId?: string
    description?: string
    metadata?: Record<string, unknown>
  }): Promise<Record<string, unknown>>
  listPlatformAudit(filters?: { limit?: number; offset?: number }): Promise<unknown[]>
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
