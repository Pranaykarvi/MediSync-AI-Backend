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

export async function getCase(id: string): Promise<Case> {
  const found = await repository.getCaseById(id)
  if (!isCase(found)) {
    throw new AppError(404, 'Case not found')
  }
  return found
}

export async function createCase(
  payload: Partial<Case>,
  actorId = 'system'
): Promise<Case> {
  const id = `CASE-${String(Date.now()).slice(-6)}`
  const patientRaw = payload.patientId
    ? await repository.getPatientById(payload.patientId)
    : null
  const patient = isPatient(patientRaw) ? patientRaw : null
  const templateRaw = (await repository.listCases())[0]
  const template = isCase(templateRaw) ? templateRaw : null

  const now = new Date().toISOString()
  const newCase: Case = {
    ...(template ?? ({} as Case)),
    ...payload,
    id,
    patientId: payload.patientId ?? 'PAT-UNKNOWN',
    patientName: patient?.name ?? payload.patientName ?? 'Unknown',
    status: payload.status ?? 'active',
    triageLevel: payload.triageLevel ?? 'yellow',
    chiefComplaint: payload.chiefComplaint ?? 'New case',
    clinicalNotes: payload.clinicalNotes ?? '',
    language: payload.language ?? 'en-IN',
    department: payload.department ?? 'General Medicine',
    assignedDoctorId: payload.assignedDoctorId ?? 'DOC-001',
    assignedDoctorName: payload.assignedDoctorName ?? 'Unassigned',
    pipelineStatus: 'idle',
    differential: [],
    agentOutputs: [],
    interAgentAgreementScore: 0,
    conflicts: [],
    riskScores: { deterioration24h: 0, readmission30d: 0, icuEscalation: 0 },
    vitals: payload.vitals ?? [],
    labResults: payload.labResults ?? [],
    uploadedDocuments: payload.uploadedDocuments ?? [],
    notes: payload.notes ?? [],
    collaborators: payload.collaborators ?? [],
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
    newCase as unknown as Record<string, unknown>,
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

export async function updateCase(id: string, updates: Partial<Case>, actorId = 'system'): Promise<Case> {
  const updated = await repository.updateCase(id, updates as Record<string, unknown>)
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

export async function triggerPipeline(caseId: string, actorId = 'system'): Promise<PipelineTriggerResponse> {
  const caseData = await getCase(caseId)
  if (caseData.pipelineStatus === 'running') {
    throw new AppError(409, 'Pipeline already running')
  }

  const jobId = `job-${caseId}-${Date.now()}`
  const startedAt = new Date().toISOString()

  await repository.updateCase(caseId, {
    pipelineStatus: 'running',
    status: 'active',
    updatedAt: startedAt,
  })
  await repository.setPipelineJob(caseId, { status: 'running', startedAt })

  await auditService.log({
    actorId,
    actionType: 'pipeline_triggered',
    entityType: 'case',
    entityId: caseId,
    description: jobId,
  })

  void runPipeline(caseId)

  return { jobId }
}

export async function getPipelineStatus(caseId: string): Promise<PipelineStatusResponse> {
  const caseData = await getCase(caseId)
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

export async function getAgentStatus(caseId: string): Promise<AgentOutput[]> {
  const caseData = await getCase(caseId)
  return caseData.agentOutputs ?? []
}

export async function retriggerAgent(caseId: string, agentId: AgentId, actorId = 'system'): Promise<void> {
  await getCase(caseId)
  await auditService.log({
    actorId,
    actionType: 'agent_retrigger',
    entityType: 'case',
    entityId: caseId,
    description: agentId,
    metadata: { agentId },
  })
  void runPipeline(caseId)
}

export async function archiveCase(id: string, actorId = 'system'): Promise<Case> {
  return updateCase(id, { status: 'closed', closedAt: new Date().toISOString() }, actorId)
}

export async function getDifferential(caseId: string) {
  const caseData = await getCase(caseId)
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
  overrideReasonNote?: string
) {
  const caseData = await getCase(caseId)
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
  await updateCase(caseId, { differential }, actorId)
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

export async function getCaseVitals(caseId: string) {
  const caseData = await getCase(caseId)
  return caseData.vitals ?? []
}

export async function addCaseVitals(caseId: string, vitals: Record<string, unknown>, actorId: string) {
  const caseData = await getCase(caseId)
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
    actorId
  )
  return entry
}

export async function getCaseLabs(caseId: string) {
  const caseData = await getCase(caseId)
  return caseData.labResults ?? []
}

export async function addCaseLabs(caseId: string, labs: unknown[], actorId: string) {
  const caseData = await getCase(caseId)
  const entries = labs.map((lab, i) => ({
    id: `LAB-${Date.now()}-${i}`,
    recordedAt: new Date().toISOString(),
    ...(typeof lab === 'object' && lab !== null ? lab : {}),
  }))
  await updateCase(caseId, { labResults: [...(caseData.labResults ?? []), ...entries as never[]] }, actorId)
  return entries
}

export async function getCaseNotes(caseId: string) {
  const caseData = await getCase(caseId)
  return caseData.notes ?? []
}

export async function addCaseNote(
  caseId: string,
  content: string,
  authorName: string,
  actorId: string
) {
  const caseData = await getCase(caseId)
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
  await updateCase(caseId, { notes: [...(caseData.notes ?? []), note] }, actorId)
  return note
}

export async function getCaseDocuments(caseId: string) {
  const caseData = await getCase(caseId)
  return caseData.uploadedDocuments ?? []
}

export async function addCaseDocument(
  caseId: string,
  file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  description: string | undefined,
  actorId: string
) {
  const caseData = await getCase(caseId)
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
    actorId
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

export async function getCaseAlerts(caseId: string) {
  const alerts = await repository.listAlerts({ caseId })
  return alerts
}

export async function getCaseConflicts(caseId: string) {
  const caseData = await getCase(caseId)
  return caseData.conflicts ?? []
}

export async function getCaseRiskScores(caseId: string) {
  const caseData = await getCase(caseId)
  return caseData.riskScores ?? { deterioration24h: 0, readmission30d: 0, icuEscalation: 0 }
}

export async function getPrintableCase(caseId: string) {
  const caseData = await getCase(caseId)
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

export async function getDetailedPipelineStatus(caseId: string) {
  const caseData = await getCase(caseId)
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
