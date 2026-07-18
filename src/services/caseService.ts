import { repository, type CaseFilters } from '../db/repository'
import { requireOrganizationId } from '../lib/requireOrganizationId'
import * as healthRecordService from './healthRecordService'
import { logger as rootLogger } from '../lib/logger'
import { runPipeline } from '../agents/orchestrator'
import * as auditService from './auditService'
import type { Case, CaseListItem, OverrideReasonCode, Vitals } from '../types/case'
import type { PipelineStatusResponse, PipelineTriggerResponse } from '../types/api'
import type { AgentId, AgentOutput } from '../types/agent'
import { AppError } from '../middleware/errorHandler'
import type { Patient } from '../types/patient'
import path from 'path'
import fs from 'fs/promises'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isCase(value: unknown): value is Case {
  return typeof value === 'object' && value !== null && 'id' in value
}

function isCaseListItem(value: unknown): value is CaseListItem {
  return typeof value === 'object' && value !== null && 'patientName' in value
}

function isPatient(value: unknown): value is Patient {
  return typeof value === 'object' && value !== null && 'name' in value && 'id' in value
}

function num(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : fallback
}

function normalizeWizardVitals(
  input: unknown,
  patientId: string,
  recordedAt: string
): Vitals[] {
  if (!input) return []
  const raw = Array.isArray(input) ? input[0] : input
  if (!raw || typeof raw !== 'object') return []
  const v = raw as Record<string, unknown>
  const weightKg = num(v.weight ?? v.weightKg)
  const heightCm = num(v.height ?? v.heightCm)
  const bmi =
    weightKg > 0 && heightCm > 0 ? Number((weightKg / (heightCm / 100) ** 2).toFixed(1)) : 0

  return [
    {
      id: `vitals-${Date.now()}`,
      patientId,
      recordedAt,
      bpSystolic: num(v.bpSystolic),
      bpDiastolic: num(v.bpDiastolic),
      heartRate: num(v.heartRate),
      respiratoryRate: num(v.respiratoryRate),
      temperatureCelsius: num(v.temperature ?? v.temperatureCelsius),
      spo2: num(v.spo2),
      weightKg,
      heightCm,
      bmi,
      recordedBy: 'intake',
    },
  ]
}

function normalizeWizardMedications(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  return input
    .map((item) => {
      if (typeof item === 'string') return item
      if (item && typeof item === 'object') {
        const m = item as Record<string, unknown>
        const name = String(m.drugName ?? m.name ?? '').trim()
        if (!name) return ''
        const dosage = String(m.dosage ?? '').trim()
        const frequency = String(m.frequency ?? '').trim()
        return [name, dosage, frequency].filter(Boolean).join(' ')
      }
      return ''
    })
    .filter(Boolean)
}

export async function listCases(filters?: CaseFilters): Promise<CaseListItem[]> {
  requireOrganizationId(filters?.organizationId)
  const items = await repository.listCaseListItems(filters)
  return items.filter(isCaseListItem)
}

function normalizeCase(
  row: Case & {
    agentConflicts?: Case['conflicts']
    interAgentAgreement?: number
    documents?: Case['uploadedDocuments']
  }
): Case {
  const rawDocs = row.uploadedDocuments ?? row.documents ?? []
  const uploadedDocuments = rawDocs.map((doc) => {
    const d = doc as Case['uploadedDocuments'][number] & { storagePath?: string }
    return {
      ...d,
      url: d.url || `/cases/${row.id}/documents/${d.id}/file`,
    }
  })
  return {
    ...row,
    conflicts: row.conflicts?.length ? row.conflicts : (row.agentConflicts ?? []),
    interAgentAgreementScore: row.interAgentAgreementScore ?? row.interAgentAgreement ?? 0,
    uploadedDocuments,
    vitals: row.vitals ?? [],
    labResults: row.labResults ?? [],
    notes: row.notes ?? [],
    differential: row.differential ?? [],
    agentOutputs: row.agentOutputs ?? [],
    collaborators: row.collaborators ?? [],
    riskScores: row.riskScores ?? { deterioration24h: 0, readmission30d: 0, icuEscalation: 0 },
  }
}

export async function getCase(id: string, organizationId?: string): Promise<Case> {
  requireOrganizationId(organizationId)
  const found = await repository.getCaseById(id, organizationId)
  if (!isCase(found)) {
    throw new AppError(404, 'Case not found')
  }
  return normalizeCase(found as Case & { agentConflicts?: Case['conflicts']; interAgentAgreement?: number })
}

export async function createCase(
  payload: Partial<Case> & {
    organizationId?: string
    patientName?: string
    patientAge?: number | string
    patientGender?: string
    patientContact?: string
    patientAbhaId?: string
    patientDistrict?: string
    patientState?: string
    patientLanguage?: string
    symptoms?: string[]
    medications?: unknown
  },
  actorId = 'system'
): Promise<Case> {
  const { organizationId: rawOrganizationId, ...casePayload } = payload
  const organizationId = requireOrganizationId(rawOrganizationId)

  const abhaId =
    casePayload.patientAbhaId ||
    (casePayload.patientId && !UUID_RE.test(casePayload.patientId)
      ? casePayload.patientId
      : undefined)

  let patient: Patient | null = null

  if (casePayload.patientId && UUID_RE.test(casePayload.patientId)) {
    const byId = await repository.getPatientById(casePayload.patientId, organizationId)
    patient = isPatient(byId) ? byId : null
  }

  if (!patient && abhaId) {
    const byAbha = await repository.getPatientByAbhaId(abhaId, organizationId)
    patient = isPatient(byAbha) ? byAbha : null
  }

  if (!patient) {
    const ageNum = Number(casePayload.patientAge)
    const age = Number.isFinite(ageNum) && ageNum > 0 ? Math.floor(ageNum) : 40
    const dob = new Date()
    dob.setFullYear(dob.getFullYear() - age)

    const createdPatient = await repository.createPatient({
      abhaId: abhaId || undefined,
      name: casePayload.patientName || 'Unknown Patient',
      dateOfBirth: dob.toISOString().slice(0, 10),
      gender: casePayload.patientGender || 'other',
      contact: casePayload.patientContact || undefined,
      language: casePayload.patientLanguage || casePayload.language || 'en',
      location: {
        district: casePayload.patientDistrict || '',
        state: casePayload.patientState || '',
        pincode: '',
        tier: 'urban',
      },
      organizationId,
      registeredBy: actorId,
    })
    if (!isPatient(createdPatient)) {
      throw new AppError(500, 'Failed to create patient for case')
    }
    patient = createdPatient
  }

  const patientId = String(patient.id)
  const now = new Date().toISOString()
  const vitals = normalizeWizardVitals(casePayload.vitals, patientId, now)
  const medications = normalizeWizardMedications(casePayload.medications)

  const newCase: Case = {
    id: '', // DB generates UUID; filled after insert
    patientId,
    patientName: patient.name ?? casePayload.patientName ?? 'Unknown',
    status: (casePayload.status as Case['status']) ?? 'active',
    triageLevel: casePayload.triageLevel ?? 'yellow',
    chiefComplaint: casePayload.chiefComplaint ?? 'New case',
    clinicalNotes: casePayload.clinicalNotes ?? '',
    language: casePayload.language ?? 'en-IN',
    department: casePayload.department ?? 'General Medicine',
    assignedDoctorId: casePayload.assignedDoctorId ?? actorId,
    assignedDoctorName: casePayload.assignedDoctorName ?? 'Unassigned',
    pipelineStatus: 'idle',
    differential: [],
    agentOutputs: [],
    interAgentAgreementScore: 0,
    conflicts: [],
    riskScores: { deterioration24h: 0, readmission30d: 0, icuEscalation: 0 },
    vitals,
    labResults: Array.isArray(casePayload.labResults) ? (casePayload.labResults as Case['labResults']) : [],
    uploadedDocuments: [],
    notes: [],
    collaborators: [],
    createdAt: now,
    updatedAt: now,
  }

  const listItem: CaseListItem = {
    id: '',
    patientId,
    patientName: newCase.patientName ?? 'Unknown',
    patientAge: patient.age ?? (Number(casePayload.patientAge) || 0),
    patientGender: patient.gender ?? casePayload.patientGender ?? 'other',
    status: newCase.status,
    triageLevel: newCase.triageLevel,
    chiefComplaint: newCase.chiefComplaint,
    assignedDoctorName: newCase.assignedDoctorName,
    department: newCase.department,
    pipelineStatus: 'idle',
    createdAt: now,
    updatedAt: now,
  }

  const inserted = await repository.createCase(
    {
      ...newCase,
      organizationId,
      patientAge: listItem.patientAge,
      patientGender: listItem.patientGender,
      symptoms: casePayload.symptoms ?? [],
      medications,
      agentConflicts: [],
    } as unknown as Record<string, unknown>,
    listItem as unknown as Record<string, unknown>
  )

  if (!isCase(inserted)) {
    throw new AppError(500, 'Failed to create case')
  }

  const created = normalizeCase(inserted as Case & { agentConflicts?: Case['conflicts']; interAgentAgreement?: number })

  await auditService.log({
    actorId,
    actionType: 'case_created',
    entityType: 'case',
    entityId: created.id,
    description: 'Case created',
    organizationId,
  })

  healthRecordService
    .createEvent({
      patientId: created.patientId,
      organizationId,
      eventType: 'case_opened',
      summary: `New case opened: ${created.chiefComplaint}`,
      clinicalData: {
        chiefComplaint: created.chiefComplaint,
        department: created.department,
        triageLevel: created.triageLevel,
        assignedDoctor: created.assignedDoctorName,
        symptoms: casePayload.symptoms ?? [],
      },
      caseId: created.id,
      recordedBy: actorId,
    })
    .catch((err) => rootLogger.warn('Health record event failed: case_opened', { err: String(err) }))

  return created
}

export async function updateCase(
  id: string,
  updates: Partial<Case> & { documents?: Case['uploadedDocuments'] },
  actorId = 'system',
  organizationId?: string
): Promise<Case> {
  requireOrganizationId(organizationId)
  const payload: Record<string, unknown> = { ...updates }
  // DB column is `documents`; API field is `uploadedDocuments`
  if ('uploadedDocuments' in payload) {
    payload.documents = payload.uploadedDocuments
    delete payload.uploadedDocuments
  }
  const updated = await repository.updateCase(id, payload, organizationId)
  if (!isCase(updated)) {
    throw new AppError(404, 'Case not found')
  }
  await auditService.log({
    actorId,
    actionType: 'case_updated',
    entityType: 'case',
    entityId: id,
    description: 'Case updated',
    organizationId,
  })

  const normalized = normalizeCase(updated as Case & { documents?: Case['uploadedDocuments'] })

  if (updates.status === 'closed' && organizationId) {
    const closedUpdates = updates as Partial<Case> & { finalDiagnosis?: string; finalIcdCode?: string; outcome?: string }
    healthRecordService
      .createEvent({
        patientId: normalized.patientId,
        organizationId,
        eventType: 'case_closed',
        summary: `Case closed. Final diagnosis: ${closedUpdates.finalDiagnosis ?? 'not recorded'}. Outcome: ${closedUpdates.outcome ?? 'not recorded'}`,
        clinicalData: {
          finalDiagnosis: closedUpdates.finalDiagnosis,
          finalIcdCode: closedUpdates.finalIcdCode,
          outcome: closedUpdates.outcome,
        },
        caseId: id,
        recordedBy: actorId,
      })
      .catch((err) => rootLogger.warn('Health record event failed: case_closed', { err: String(err) }))
  }

  return normalized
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
    organizationId,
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
    organizationId,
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
    organizationId,
  })

  if ((decision === 'accepted' || decision === 'modified') && organizationId) {
    const candidate = differential.find((dx) => dx.id === dxId)
    if (candidate) {
      healthRecordService
        .createEvent({
          patientId: caseData.patientId,
          organizationId,
          eventType: 'diagnosis_accepted',
          summary: `Doctor ${decision} diagnosis: ${candidate.modifiedDiagnosis ?? candidate.diagnosisName} (${candidate.icdCode || 'no ICD'}) with ${Math.round(Number(candidate.confidence ?? 0) * 100)}% AI confidence`,
          clinicalData: {
            diagnosisName: candidate.diagnosisName,
            modifiedDiagnosis: candidate.modifiedDiagnosis,
            icdCode: candidate.icdCode,
            confidence: candidate.confidence,
            agentAgreementScore: candidate.agentAgreementScore,
            rank: candidate.rank,
            doctorDecision: decision,
            doctorNote,
          },
          caseId,
          recordedBy: actorId,
        })
        .catch((err) =>
          rootLogger.warn('Health record event failed: diagnosis_accepted', { err: String(err) })
        )
    }
  }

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

  if (organizationId) {
    const v = entry as Record<string, unknown>
    healthRecordService
      .createEvent({
        patientId: caseData.patientId,
        organizationId,
        eventType: 'vitals_recorded',
        summary: `Vitals recorded: BP ${v.bpSystolic ?? '—'}/${v.bpDiastolic ?? '—'}, HR ${v.heartRate ?? '—'}, Temp ${v.temperatureCelsius ?? '—'}°C, SpO2 ${v.spo2 ?? '—'}%`,
        clinicalData: {
          bpSystolic: v.bpSystolic,
          bpDiastolic: v.bpDiastolic,
          heartRate: v.heartRate,
          respiratoryRate: v.respiratoryRate,
          temperatureCelsius: v.temperatureCelsius,
          spo2: v.spo2,
          weightKg: v.weightKg,
          heightCm: v.heightCm,
          bmi: v.bmi,
        },
        caseId,
        recordedBy: actorId,
      })
      .catch((err) =>
        rootLogger.warn('Health record event failed: vitals_recorded', { err: String(err) })
      )
  }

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

  if (organizationId && entries.length > 0) {
    const rows = entries as Array<Record<string, unknown>>
    const labName = (l: Record<string, unknown>) => String(l.name ?? l.testName ?? 'test')
    healthRecordService
      .createEvent({
        patientId: caseData.patientId,
        organizationId,
        eventType: 'lab_result_added',
        summary: `${rows.length} lab result${rows.length > 1 ? 's' : ''} added: ${rows
          .slice(0, 6)
          .map((l) => `${labName(l)} ${l.value ?? ''} ${l.unit ?? ''}`.trim())
          .join(', ')}`,
        clinicalData: {
          results: rows.map((l) => ({
            testName: labName(l),
            value: l.value,
            unit: l.unit,
            status: l.status,
            panel: l.panel,
          })),
          abnormalCount: rows.filter((l) => l.status && l.status !== 'normal').length,
          criticalCount: rows.filter((l) => l.status === 'critical').length,
        },
        caseId,
        recordedBy: actorId,
      })
      .catch((err) =>
        rootLogger.warn('Health record event failed: lab_result_added', { err: String(err) })
      )
  }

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

  if (organizationId) {
    healthRecordService
      .createEvent({
        patientId: caseData.patientId,
        organizationId,
        eventType: 'clinical_note_added',
        summary: `Clinical note added by ${authorName}: ${content.slice(0, 100)}${content.length > 100 ? '...' : ''}`,
        clinicalData: {
          authorName,
          contentLength: content.length,
          language: caseData.language ?? 'en-IN',
        },
        caseId,
        recordedBy: actorId,
      })
      .catch((err) =>
        rootLogger.warn('Health record event failed: clinical_note_added', { err: String(err) })
      )
  }

  return note
}

export async function getCaseDocuments(caseId: string, organizationId?: string) {
  const caseData = await getCase(caseId, organizationId)
  return caseData.uploadedDocuments ?? []
}

function mimeFromExt(ext: string, fileType: string): string {
  if (ext === 'pdf' || fileType === 'pdf') return 'application/pdf'
  if (ext === 'png') return 'image/png'
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'webp') return 'image/webp'
  if (fileType === 'image') return 'image/jpeg'
  return 'application/octet-stream'
}

function resolveLocalUploadPath(storagePath: string): string {
  const relative = storagePath.replace(/^local:\/\//, '')
  return path.join(process.cwd(), relative)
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
  const storagePath = `uploads/${caseId}/${Date.now()}.${ext}`
  const fileType =
    ext === 'pdf' ? 'pdf' : ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext) ? 'image' : 'pdf'
  const docId = `DOC-${Date.now()}`
  const { logger } = await import('../lib/logger')

  // Persist locally for fast preview / offline fallback
  const absolutePath = path.join(process.cwd(), storagePath)
  await fs.mkdir(path.dirname(absolutePath), { recursive: true })
  await fs.writeFile(absolutePath, file.buffer)

  // Upload to Supabase Storage (auto-creates bucket if missing)
  const { uploadToStorage } = await import('./storageService')
  const uploadResult = await uploadToStorage(storagePath, file.buffer, file.mimetype)
  const storedInBucket = uploadResult.ok
  if (!storedInBucket) {
    logger.warn('Supabase storage upload failed — local copy retained', {
      caseId,
      error: uploadResult.error,
    })
  }

  // Parse / OCR → searchable text for Pinecone vault
  const { extractDocumentText } = await import('./ocrService')
  const ocr = await extractDocumentText({
    buffer: file.buffer,
    fileName: file.originalname,
    mimeType: file.mimetype,
  })

  const doc = {
    id: docId,
    caseId,
    patientId: caseData.patientId,
    fileName: file.originalname,
    fileType: fileType as 'pdf' | 'image' | 'dicom',
    url: `/cases/${caseId}/documents/${docId}/file`,
    storagePath: storedInBucket ? storagePath : `local://${storagePath}`,
    ocrStatus: ocr.status === 'complete' ? ('complete' as const) : ('failed' as const),
    ocrText: ocr.text || undefined,
    fileSizeBytes: file.size,
    description,
    uploadedBy: actorId,
    uploadedAt: new Date().toISOString(),
  }

  const existing = caseData.uploadedDocuments ?? []
  await updateCase(
    caseId,
    { uploadedDocuments: [...existing, doc as never] },
    actorId,
    organizationId
  )

  // Embed into Pinecone (+ document_embeddings) when text + org are available
  let indexedChunks = 0
  if (ocr.text.trim() && organizationId) {
    try {
      const { indexDocument } = await import('./vaultService')
      const indexed = await indexDocument({
        documentId: docId,
        organizationId,
        patientId: caseData.patientId,
        caseId,
        fileName: file.originalname,
        fileType: String(fileType),
        ocrText: ocr.text,
      })
      indexedChunks = indexed.chunkCount
      logger.info('Document indexed into vault', {
        caseId,
        documentId: docId,
        chunkCount: indexedChunks,
        status: indexed.status,
      })
    } catch (err) {
      logger.warn('Vault / Pinecone indexing failed after upload', {
        caseId,
        documentId: docId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  } else if (!ocr.text.trim()) {
    logger.warn('Document uploaded but OCR produced no text — vault index skipped', {
      caseId,
      documentId: docId,
      fileName: file.originalname,
      ocrStatus: ocr.status,
    })
  }

  await auditService.log({
    actorId,
    actionType: 'document_uploaded',
    entityType: 'case',
    entityId: caseId,
    description: `${file.originalname} (ocr=${ocr.status}, chunks=${indexedChunks})`,
    organizationId,
  })

  if (organizationId) {
    healthRecordService
      .createEvent({
        patientId: caseData.patientId,
        organizationId,
        eventType: 'document_uploaded',
        summary: `Document uploaded and processed: ${file.originalname} (${fileType})`,
        clinicalData: {
          fileName: file.originalname,
          fileType,
          ocrTextLength: ocr.text.length,
          hasOcrText: ocr.text.trim().length > 0,
          indexedChunks,
        },
        caseId,
        recordedBy: actorId,
      })
      .catch((err) =>
        rootLogger.warn('Health record event failed: document_uploaded', { err: String(err) })
      )
  }

  return { ...doc, indexedChunks }
}

export async function getCaseDocumentFile(
  caseId: string,
  docId: string,
  organizationId?: string
): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
  const caseData = await getCase(caseId, organizationId)
  const docs = (caseData.uploadedDocuments ?? []) as Array<
    Case['uploadedDocuments'][number] & { storagePath?: string; id: string }
  >
  const doc = docs.find((d) => d.id === docId)
  if (!doc) {
    throw new AppError(404, 'Document not found')
  }

  const storagePath = (doc as { storagePath?: string }).storagePath
  const ext = doc.fileName.split('.').pop()?.toLowerCase() ?? ''
  const contentType = mimeFromExt(ext, doc.fileType)

  if (storagePath) {
    const localPath = resolveLocalUploadPath(storagePath)
    try {
      const buffer = await fs.readFile(localPath)
      return { buffer, contentType, fileName: doc.fileName }
    } catch {
      /* fall through to Supabase */
    }

    const { downloadFromStorage } = await import('./storageService')
    const remote = await downloadFromStorage(storagePath)
    if ('buffer' in remote) {
      return { buffer: remote.buffer, contentType, fileName: doc.fileName }
    }
  }

  throw new AppError(
    404,
    'Document file is not available for preview. The file may not have been stored in Supabase — please re-upload.'
  )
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

export async function getCaseFhirBundle(caseId: string, organizationId?: string) {
  const caseData = await getCase(caseId, organizationId)
  const { caseToFHIRBundle } = await import('../lib/fhir')
  return caseToFHIRBundle({
    id: caseData.id,
    chiefComplaint: caseData.chiefComplaint,
    status: caseData.status,
    createdAt: caseData.createdAt,
    patient: {
      id: caseData.patientId,
      name: caseData.patientName ?? 'Unknown',
      gender: undefined,
      abhaId: undefined,
    },
    diagnoses: (caseData.differential ?? []).map((d) => ({
      id: d.id,
      patientId: caseData.patientId,
      diagnosisName: d.diagnosisName,
      icdCode: d.icdCode || 'unknown',
      recordedAt: caseData.updatedAt,
    })),
    vitals: (caseData.vitals ?? []).flatMap((v) => [
      {
        id: `${v.id}-hr`,
        patientId: caseData.patientId,
        testName: 'Heart rate',
        value: v.heartRate,
        unit: 'bpm',
        recordedAt: v.recordedAt,
      },
      {
        id: `${v.id}-spo2`,
        patientId: caseData.patientId,
        testName: 'SpO2',
        value: v.spo2,
        unit: '%',
        recordedAt: v.recordedAt,
      },
    ]),
  })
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

export async function assignDoctor(
  caseId: string,
  assignedDoctorId: string,
  actorId: string,
  organizationId?: string
): Promise<{ assignedDoctorId: string; assignedDoctorName: string }> {
  requireOrganizationId(organizationId)
  const memberRaw = await repository.getOrganizationMemberByClerkId(assignedDoctorId)
  const member = memberRaw as Record<string, unknown> | null
  if (
    !member ||
    String(member.role) !== 'doctor' ||
    String(member.organizationId ?? member.organization_id) !== organizationId
  ) {
    throw new AppError(400, 'Assigned user must be an active doctor in this organization')
  }

  const doctorName = String(member.name ?? member.email ?? assignedDoctorId)

  await updateCase(
    caseId,
    { assignedDoctorId, assignedDoctorName: doctorName },
    actorId,
    organizationId
  )

  await auditService.log({
    actorId,
    actionType: 'doctor_assigned',
    entityType: 'case',
    entityId: caseId,
    description: `Assigned case to ${doctorName} (${assignedDoctorId})`,
    organizationId,
  })

  return { assignedDoctorId, assignedDoctorName: doctorName }
}
