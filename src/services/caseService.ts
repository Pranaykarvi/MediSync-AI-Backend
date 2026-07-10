import { repository, type CaseFilters } from '../db/repository'
import { runPipeline } from '../agents/orchestrator'
import * as auditService from './auditService'
import type { Case, CaseListItem, OverrideReasonCode } from '../types/case'
import type { PipelineStatusResponse, PipelineTriggerResponse } from '../types/api'
import type { AgentId, AgentOutput } from '../types/agent'
import { AppError } from '../middleware/errorHandler'
import type { Patient } from '../types/patient'

function isCase(value: unknown): value is Case {
  return typeof value === 'object' && value !== null && 'id' in value
}

function isCaseListItem(value: unknown): value is CaseListItem {
  return typeof value === 'object' && value !== null && 'patientName' in value
}

function isPatient(value: unknown): value is Patient {
  return typeof value === 'object' && value !== null && 'name' in value
}

export async function listCases(filters?: CaseFilters): Promise<CaseListItem[]> {
  const items = await repository.listCaseListItems(filters)
  return items.filter(isCaseListItem)
}

function normalizeCase(row: Case & { agentConflicts?: Case['conflicts']; interAgentAgreement?: number }): Case {
  return {
    ...row,
    conflicts: row.conflicts?.length ? row.conflicts : (row.agentConflicts ?? []),
    interAgentAgreementScore: row.interAgentAgreementScore ?? row.interAgentAgreement ?? 0,
  }
}

export async function getCase(id: string, organizationId?: string): Promise<Case> {
  const found = await repository.getCaseById(id, organizationId)
  if (!isCase(found)) {
    throw new AppError(404, 'Case not found')
  }
  return normalizeCase(found as Case & { agentConflicts?: Case['conflicts']; interAgentAgreement?: number })
}

export async function createCase(
  payload: Partial<Case> & { organizationId?: string },
  actorId = 'system'
): Promise<Case> {
  const { organizationId, ...casePayload } = payload
  const id = `CASE-${String(Date.now()).slice(-6)}`
  const patientRaw = casePayload.patientId
    ? await repository.getPatientById(casePayload.patientId, organizationId)
    : null
  const patient = isPatient(patientRaw) ? patientRaw : null
  const templateRaw = organizationId
    ? (await repository.listCases({ organizationId }))[0]
    : undefined
  const template = isCase(templateRaw) ? templateRaw : null

  const now = new Date().toISOString()
  const newCase: Case = {
    ...(template ?? ({} as Case)),
    ...casePayload,
    id,
    patientId: casePayload.patientId ?? 'PAT-UNKNOWN',
    patientName: patient?.name ?? casePayload.patientName ?? 'Unknown',
    status: casePayload.status ?? 'active',
    triageLevel: casePayload.triageLevel ?? 'yellow',
    chiefComplaint: casePayload.chiefComplaint ?? 'New case',
    clinicalNotes: casePayload.clinicalNotes ?? '',
    language: casePayload.language ?? 'en-IN',
    department: casePayload.department ?? 'General Medicine',
    assignedDoctorId: casePayload.assignedDoctorId ?? 'DOC-001',
    assignedDoctorName: casePayload.assignedDoctorName ?? 'Unassigned',
    pipelineStatus: 'idle',
    differential: [],
    agentOutputs: [],
    interAgentAgreementScore: 0,
    conflicts: [],
    riskScores: { deterioration24h: 0, readmission30d: 0, icuEscalation: 0 },
    vitals: casePayload.vitals ?? [],
    labResults: casePayload.labResults ?? [],
    uploadedDocuments: casePayload.uploadedDocuments ?? [],
    notes: casePayload.notes ?? [],
    collaborators: casePayload.collaborators ?? [],
    createdAt: now,
    updatedAt: now,
  }

  const listItem: CaseListItem = {
    id,
    patientId: newCase.patientId,
    patientName: newCase.patientName ?? 'Unknown',
    patientAge: patient?.age ?? 0,
    patientGender: patient?.gender ?? 'other',
    status: newCase.status,
    triageLevel: newCase.triageLevel,
    chiefComplaint: newCase.chiefComplaint,
    assignedDoctorName: newCase.assignedDoctorName,
    department: newCase.department,
    pipelineStatus: 'idle',
    createdAt: now,
    updatedAt: now,
  }

  await repository.createCase(
    { ...newCase, organizationId } as unknown as Record<string, unknown>,
    listItem as unknown as Record<string, unknown>
  )
  await auditService.log({
    actorId,
    actionType: 'case_created',
    entityType: 'case',
    entityId: id,
    description: 'Case created',
  })

  return newCase
}

export async function updateCase(
  id: string,
  updates: Partial<Case>,
  actorId = 'system',
  organizationId?: string
): Promise<Case> {
  const updated = await repository.updateCase(id, updates as Record<string, unknown>, organizationId)
  if (!isCase(updated)) {
    throw new AppError(404, 'Case not found')
  }
  await auditService.log({
    actorId,
    actionType: 'case_updated',
    entityType: 'case',
    entityId: id,
    description: 'Case updated',
  })
  return updated
}

export async function triggerPipeline(
  caseId: string,
  actorId = 'system',
  organizationId?: string
): Promise<PipelineTriggerResponse> {
  const caseData = await getCase(caseId, organizationId)
  if (caseData.pipelineStatus === 'running') {
    throw new AppError(409, 'Pipeline already running')
  }

  const jobId = `job-${caseId}-${Date.now()}`
  const startedAt = new Date().toISOString()

  await repository.updateCase(
    caseId,
    {
      pipelineStatus: 'running',
      status: 'active',
      updatedAt: startedAt,
    },
    organizationId
  )
  await repository.setPipelineJob(caseId, { status: 'running', startedAt })

  await auditService.log({
    actorId,
    actionType: 'pipeline_triggered',
    entityType: 'case',
    entityId: caseId,
    description: jobId,
  })

  void runPipeline(caseId, organizationId)

  return { jobId }
}

export async function getPipelineStatus(caseId: string, organizationId?: string): Promise<PipelineStatusResponse> {
  const caseData = await getCase(caseId, organizationId)
  const job = await repository.getPipelineJob(caseId)
  const agents = caseData.agentOutputs ?? []
  const completedAgents = agents.filter((a) => a.status === 'complete').length

  return {
    status: caseData.pipelineStatus,
    startedAt: job?.startedAt,
    completedAt: job?.completedAt,
    agents,
    completedAgents,
    totalAgents: 8,
    interAgentAgreement: caseData.interAgentAgreementScore ?? null,
  }
}

export async function getAgentStatus(caseId: string, organizationId?: string): Promise<AgentOutput[]> {
  const caseData = await getCase(caseId, organizationId)
  return caseData.agentOutputs ?? []
}

export async function retriggerAgent(
  caseId: string,
  agentId: AgentId,
  actorId = 'system',
  organizationId?: string
): Promise<void> {
  await getCase(caseId, organizationId)
  await auditService.log({
    actorId,
    actionType: 'agent_retrigger',
    entityType: 'case',
    entityId: caseId,
    description: agentId,
    metadata: { agentId },
  })
  void runPipeline(caseId, organizationId)
}

export async function archiveCase(
  id: string,
  actorId = 'system',
  organizationId?: string
): Promise<Case> {
  return updateCase(id, { status: 'closed', closedAt: new Date().toISOString() }, actorId, organizationId)
}

export async function getDifferential(caseId: string, organizationId?: string) {
  const caseData = await getCase(caseId, organizationId)
  return caseData.differential ?? []
}

export async function updateDiagnosisDecision(
  caseId: string,
  dxId: string,
  decision: 'accepted' | 'rejected' | 'modified',
  actorId: string,
  doctorNote?: string,
  modifiedDiagnosis?: string,
  overrideReasonCode?: OverrideReasonCode,
  overrideReasonNote?: string,
  organizationId?: string
) {
  const caseData = await getCase(caseId, organizationId)
  const differential = (caseData.differential ?? []).map((dx) =>
    dx.id === dxId
      ? {
          ...dx,
          doctorDecision: decision,
          doctorNote,
          modifiedDiagnosis,
          overrideReasonCode,
          overrideReasonNote,
        }
      : dx
  )
  await updateCase(caseId, { differential }, actorId, organizationId)
  await auditService.log({
    actorId,
    actionType: decision === 'accepted' ? 'diagnosis_accepted' : 'diagnosis_rejected',
    entityType: 'case',
    entityId: caseId,
    description: `${decision} diagnosis ${dxId}`,
    metadata: { overrideReasonCode, overrideReasonNote },
  })
  return differential
}

export async function getCaseVitals(caseId: string, organizationId?: string) {
  const caseData = await getCase(caseId, organizationId)
  return caseData.vitals ?? []
}

export async function addCaseVitals(
  caseId: string,
  vitals: Record<string, unknown>,
  actorId: string,
  organizationId?: string
) {
  const caseData = await getCase(caseId, organizationId)
  const entry = {
    id: `VIT-${Date.now()}`,
    patientId: caseData.patientId,
    caseId,
    recordedAt: new Date().toISOString(),
    recordedBy: actorId,
    ...vitals,
  }
  await updateCase(
    caseId,
    { vitals: [...(caseData.vitals ?? []), entry as never] },
    actorId,
    organizationId
  )
  return entry
}

export async function getCaseLabs(caseId: string, organizationId?: string) {
  const caseData = await getCase(caseId, organizationId)
  return caseData.labResults ?? []
}

export async function addCaseLabs(
  caseId: string,
  labs: unknown[],
  actorId: string,
  organizationId?: string
) {
  const caseData = await getCase(caseId, organizationId)
  const entries = labs.map((lab, i) => ({
    id: `LAB-${Date.now()}-${i}`,
    recordedAt: new Date().toISOString(),
    ...(typeof lab === 'object' && lab !== null ? lab : {}),
  }))
  await updateCase(caseId, { labResults: [...(caseData.labResults ?? []), ...entries as never[]] }, actorId, organizationId)
  return entries
}

export async function getCaseNotes(caseId: string, organizationId?: string) {
  const caseData = await getCase(caseId, organizationId)
  return caseData.notes ?? []
}

export async function addCaseNote(
  caseId: string,
  content: string,
  authorName: string,
  actorId: string,
  organizationId?: string
) {
  const caseData = await getCase(caseId, organizationId)
  const note = {
    id: `NOTE-${Date.now()}`,
    caseId,
    authorId: actorId,
    authorName,
    content,
    language: caseData.language ?? 'en-IN',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  await updateCase(caseId, { notes: [...(caseData.notes ?? []), note] }, actorId, organizationId)
  return note
}

export async function getCaseDocuments(caseId: string, organizationId?: string) {
  const caseData = await getCase(caseId, organizationId)
  return caseData.uploadedDocuments ?? []
}

export async function addCaseDocument(
  caseId: string,
  file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  description: string | undefined,
  actorId: string,
  organizationId?: string
) {
  const caseData = await getCase(caseId, organizationId)
  const ext = file.originalname.split('.').pop()?.toLowerCase() ?? 'bin'
  const doc = {
    id: `DOC-${Date.now()}`,
    caseId,
    patientId: caseData.patientId,
    fileName: file.originalname,
    fileType: ext === 'pdf' ? 'pdf' : 'image',
    storagePath: `uploads/${caseId}/${Date.now()}.${ext}`,
    ocrStatus: 'pending',
    fileSizeBytes: file.size,
    description,
    uploadedBy: actorId,
    uploadedAt: new Date().toISOString(),
  }
  await updateCase(
    caseId,
    { uploadedDocuments: [...(caseData.uploadedDocuments ?? []), doc as never] },
    actorId,
    organizationId
  )
  await auditService.log({
    actorId,
    actionType: 'document_uploaded',
    entityType: 'case',
    entityId: caseId,
    description: file.originalname,
  })
  return doc
}

export async function getCaseAlerts(caseId: string, organizationId?: string) {
  const alerts = await repository.listAlerts({ caseId, organizationId })
  return alerts
}

export async function getCaseConflicts(caseId: string, organizationId?: string) {
  const caseData = await getCase(caseId, organizationId)
  return caseData.conflicts ?? []
}

export async function getCaseRiskScores(caseId: string, organizationId?: string) {
  const caseData = await getCase(caseId, organizationId)
  return caseData.riskScores ?? { deterioration24h: 0, readmission30d: 0, icuEscalation: 0 }
}

export async function getPrintableCase(caseId: string, organizationId?: string) {
  const caseData = await getCase(caseId, organizationId)
  return {
    caseId: caseData.id,
    patientName: caseData.patientName,
    chiefComplaint: caseData.chiefComplaint,
    triageLevel: caseData.triageLevel,
    department: caseData.department,
    assignedDoctorName: caseData.assignedDoctorName,
    differential: caseData.differential?.slice(0, 5) ?? [],
    riskScores: caseData.riskScores,
    vitals: caseData.vitals?.slice(-1)[0] ?? null,
    generatedAt: new Date().toISOString(),
  }
}

export async function getDetailedPipelineStatus(caseId: string, organizationId?: string) {
  const caseData = await getCase(caseId, organizationId)
  const job = await repository.getPipelineJob(caseId)
  const agents = (caseData.agentOutputs ?? []).map((a) => ({
    agentId: a.agentId,
    status: a.status,
    confidence: a.confidence,
    summary: a.summary,
    durationMs: a.durationMs,
  }))
  const completedAgents = agents.filter((a) => a.status === 'complete').length

  return {
    caseId,
    pipelineStatus: caseData.pipelineStatus,
    pipelineStartedAt: job?.startedAt,
    agents,
    completedAgents,
    totalAgents: 8,
    interAgentAgreement: caseData.interAgentAgreementScore ?? null,
  }
}
