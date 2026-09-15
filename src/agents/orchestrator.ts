import { repository } from '../db/repository'
import { logger } from '../lib/logger'
import { env } from '../config/env'
import type { AgentOutput, AgentId } from '../types/agent'
import { AGENT_IDS } from '../types/agent'
import type {
  Case,
  CaseConflict,
  ConsensusComputation,
  DiagnosisCandidate,
  DrugWarning,
  EvidenceItem,
  LabResult,
  RiskScores,
  UploadedDocument,
  Vitals,
} from '../types/case'
import type { Patient } from '../types/patient'
import type { Alert } from '../types/alert'
import type { AgentContext, AgentResult, UploadedDocumentContext, VitalsData } from './types'
import * as auditService from '../services/auditService'
import { shouldTriggerDebate, saveRDSAndRecalibrate } from '../services/crdlThresholdService'
import {
  createBlackboard,
  getCompletedAgentIds,
  restoreBlackboard,
  seedBlackboardContext,
  serializeBlackboardTrace,
} from './blackboard'
import { applyUnresolvedConflictPenalty, detectConflicts } from './conflicts'
import { runDebatesForConflicts } from './debateCoordinator'
import { agentRegistry, runRegistryPipeline } from './registry'
import { withCaseLock } from '../lib/caseLock'

export const ORCHESTRATOR_VERSION = 'v2-debate'

function isCase(value: unknown): value is Case {
  return typeof value === 'object' && value !== null && 'id' in value && 'patientId' in value
}

function isPatient(value: unknown): value is Patient {
  return typeof value === 'object' && value !== null && 'id' in value && 'name' in value
}

/**
 * Extract a flat medication name list from the case's `medications` JSONB.
 * The wizard stores either strings ("Metformin 500mg BD") or objects with
 * drugName/name fields; normalize both to strings for the drug-safety agent.
 */
function extractMedications(caseData: Case): string[] {
  const raw = (caseData as Case & { medications?: unknown }).medications
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => {
      if (typeof item === 'string') return item.trim()
      if (item && typeof item === 'object') {
        const m = item as Record<string, unknown>
        const name = String(m.drugName ?? m.name ?? m.genericName ?? '').trim()
        const dosage = String(m.dosage ?? '').trim()
        return [name, dosage].filter(Boolean).join(' ').trim()
      }
      return ''
    })
    .filter((s): s is string => s.length > 0)
}

/**
 * The persisted case row exposes uploaded documents under the `documents`
 * JSONB column (getCaseById maps it verbatim). Earlier code read
 * `uploadedDocuments`, which only exists after caseService normalization, so
 * the imaging agent received an empty list in production. Read both.
 */
function extractDocuments(caseData: Case): UploadedDocument[] {
  const raw =
    (caseData as Case & { documents?: unknown }).documents ??
    caseData.uploadedDocuments ??
    []
  return Array.isArray(raw) ? (raw as UploadedDocument[]) : []
}

function latestVitals(vitals: Vitals[]): VitalsData | null {
  if (vitals.length === 0) return null
  const v = vitals[vitals.length - 1]
  return {
    bpSystolic: v.bpSystolic,
    bpDiastolic: v.bpDiastolic,
    heartRate: v.heartRate,
    respiratoryRate: v.respiratoryRate,
    temperatureCelsius: v.temperatureCelsius,
    spo2: v.spo2,
    weightKg: v.weightKg,
    heightCm: v.heightCm,
    bmi: v.bmi,
  }
}

async function buildContext(caseData: Case): Promise<AgentContext> {
  const { requireOrganizationId } = await import('../lib/requireOrganizationId')
  const orgId = requireOrganizationId(
    (caseData as Case & { organizationId?: string }).organizationId
  )
  const patientRaw = await repository.getPatientById(caseData.patientId, orgId)
  const patient = isPatient(patientRaw) ? patientRaw : null
  const allCases = (
    await repository.listCases({ organizationId: orgId })
  ).filter(isCase)
  const pastCases = allCases.filter(
    (c) => c.patientId === caseData.patientId && c.id !== caseData.id
  )

  const documents = extractDocuments(caseData)
  const uploadedDocuments: UploadedDocumentContext[] = documents.map((d) => ({
    id: d.id,
    fileType: d.fileType,
    ocrText: d.ocrText,
    ocrStatus: d.ocrStatus,
  }))

  return {
    caseId: caseData.id,
    patientId: caseData.patientId,
    clinicalNotes: caseData.clinicalNotes ?? '',
    chiefComplaint: caseData.chiefComplaint,
    language: caseData.language ?? 'en-IN',
    vitals: latestVitals(caseData.vitals ?? []),
    labResults: (caseData.labResults ?? []).map((lab: LabResult) => ({
      testName: lab.name,
      value: lab.value,
      unit: lab.unit,
      referenceMin: lab.referenceMin,
      referenceMax: lab.referenceMax,
      status: lab.status,
    })),
    medications: extractMedications(caseData),
    uploadedDocumentIds: documents.map((d) => d.id),
    uploadedDocuments,
    patientHistory: {
      chronicConditions: patient?.chronicConditions ?? [],
      allergies: patient?.allergies ?? [],
      pastCaseSummaries: pastCases.map((c) => `${c.chiefComplaint} (${c.status})`),
      age: patient?.age ?? 0,
      gender: patient?.gender ?? 'other',
    },
    district: patient?.location?.district ?? '',
    state: patient?.location?.state ?? '',
  }
}

function resultToOutput(result: AgentResult): AgentOutput {
  const now = new Date().toISOString()
  return {
    agentId: result.agentId,
    status: result.status === 'error' ? 'error' : 'complete',
    confidence: result.confidence,
    summary: result.summary,
    rawOutput: result.rawOutput,
    sourcesUsed: result.sourcesUsed,
    completedAt: now,
    durationMs: result.durationMs,
    errorMessage: result.errorMessage,
    modelVersion: env.OPENAI_MODEL,
  }
}

export function buildConsensusDifferential(
  hypothesis: AgentResult,
  results: Map<AgentId, AgentResult>,
  conflicts: CaseConflict[],
  registry: typeof agentRegistry = agentRegistry
): DiagnosisCandidate[] {
  const hypotheses =
    (hypothesis.rawOutput.hypotheses as Array<{
      rank: number
      diagnosisName: string
      icdCode: string
      confidence: number
    }>) ?? []

  // Weights come from the registry — never a hardcoded agent list — so any
  // newly registered agent contributes to consensus automatically. Only
  // agents that completed successfully participate; their registered weights
  // are normalized to sum to 1.0 so partial runs still score validly.
  const completedIds = new Set<AgentId>(
    Array.from(results.entries())
      .filter(([, r]) => r.status === 'complete')
      .map(([id]) => id)
  )
  if (hypothesis.status === 'complete') completedIds.add('hypothesis')

  const weightMap = new Map<AgentId, number>()
  let totalWeight = 0
  for (const [agentId, registration] of Object.entries(registry) as Array<
    [AgentId, (typeof registry)[AgentId]]
  >) {
    if (completedIds.has(agentId)) {
      weightMap.set(agentId, registration.consensusWeight)
      totalWeight += registration.consensusWeight
    }
  }
  if (totalWeight > 0) {
    for (const [agentId, weight] of weightMap.entries()) {
      weightMap.set(agentId, weight / totalWeight)
    }
  }

  const agentScores: Record<string, number> = {}
  for (const agentId of weightMap.keys()) {
    if (agentId === 'hypothesis') continue
    agentScores[agentId] = results.get(agentId)?.confidence ?? 50
  }

  const agentWeights: Record<string, number> = Object.fromEntries(weightMap)
  const conflictPenalty = applyUnresolvedConflictPenalty(conflicts)

  // Wire real agent evidence/warnings into each candidate (Task 1.2). The
  // evidence agent keys its output by diagnosis name; the drug agent produces
  // case-level interaction warnings that apply regardless of diagnosis.
  const evidenceByDiagnosis =
    (results.get('evidence')?.rawOutput.evidence_by_diagnosis as
      | Record<string, Array<Record<string, unknown>>>
      | undefined) ?? {}
  const normalizedEvidence = new Map<string, Array<Record<string, unknown>>>()
  for (const [dx, items] of Object.entries(evidenceByDiagnosis)) {
    normalizedEvidence.set(dx.toLowerCase().trim(), items)
  }
  const drugWarningsRaw =
    (results.get('drug')?.rawOutput.warnings as
      | Array<{
          severity: DrugWarning['severity']
          drug1: string
          drug2: string
          description: string
          recommendation: string
        }>
      | undefined) ?? []
  const drugWarnings: DrugWarning[] = drugWarningsRaw.map((w, i) => ({
    id: `DW-${i + 1}`,
    severity: w.severity,
    drug1: w.drug1,
    drug2: w.drug2,
    description: w.description,
    recommendation: w.recommendation,
  }))
  // Lab-disagreement conflicts become contradicting factors on the top diagnosis.
  const labContradictions = conflicts
    .filter((c) => c.agent2Id === 'lab' && !c.resolvedByOrchestrator)
    .map((c) => c.agent2Claim)

  return hypotheses.slice(0, 5).map((h, index) => {
    let weighted = h.confidence * (weightMap.get('hypothesis') ?? 0)
    for (const [agentId, weight] of weightMap.entries()) {
      if (agentId === 'hypothesis') continue
      weighted += (agentScores[agentId] ?? 50) * weight
    }

    let finalConfidence = Math.min(0.95, weighted / 100)
    if (conflictPenalty > 0) finalConfidence = Math.max(0.1, finalConfidence - conflictPenalty)

    const consensusComputation: ConsensusComputation = {
      agentScores: { ...agentScores, hypothesis: h.confidence },
      agentWeights,
      weightedSum: weighted,
      conflictPenalty,
    }

    const rawItems = normalizedEvidence.get(h.diagnosisName.toLowerCase().trim()) ?? []
    const supportingEvidence: EvidenceItem[] = rawItems.map((item, i) => ({
      id: `EV-${index + 1}-${i + 1}`,
      source: String(item.source ?? 'Unknown source'),
      sourceType: (item.sourceType as EvidenceItem['sourceType']) ?? 'literature',
      qualityLevel: (item.qualityLevel as EvidenceItem['qualityLevel']) ?? 'medium',
      excerpt: String(item.excerpt ?? ''),
      url: typeof item.url === 'string' ? item.url : undefined,
      publishedYear:
        typeof item.publishedYear === 'number' ? item.publishedYear : undefined,
    }))

    return {
      id: `DIAG-${Date.now()}-${index + 1}`,
      rank: index + 1,
      diagnosisName: h.diagnosisName,
      icdCode: h.icdCode,
      confidence: Math.round(finalConfidence * 100) / 100,
      supportingEvidence,
      contradictingFactors: index === 0 ? labContradictions : [],
      drugWarnings,
      recommendedTests: ['Confirmatory workup as clinically indicated'],
      doctorDecision: 'pending',
      agentAgreementScore: Math.max(
        0.5,
        1 - conflicts.filter((c) => !c.resolvedByOrchestrator).length * 0.15
      ),
      consensusComputation,
    }
  })
}

function computeRiskScores(context: AgentContext, differential: DiagnosisCandidate[]): RiskScores {
  let deterioration = 25
  let readmission = 20
  let icu = 15

  if (context.vitals?.spo2 !== null && (context.vitals?.spo2 ?? 100) < 90) {
    deterioration += 40
    icu += 35
  }
  if (context.vitals?.heartRate !== null && (context.vitals?.heartRate ?? 0) > 120) {
    deterioration += 15
  }
  for (const lab of context.labResults) {
    if (lab.status === 'critical') deterioration += 10
  }
  if ((differential[0]?.confidence ?? 0) > 0.8) readmission += 5

  return {
    deterioration24h: Math.min(95, deterioration),
    readmission30d: Math.min(90, readmission),
    icuEscalation: Math.min(95, icu),
  }
}

function computeAgreement(results: AgentResult[], conflicts: CaseConflict[]): number {
  const completed = results.filter((r) => r.status === 'complete')
  const avg = completed.reduce((sum, r) => sum + r.confidence, 0) / Math.max(completed.length, 1)
  const unresolved = conflicts.filter((c) => !c.resolvedByOrchestrator).length
  return Math.max(0.4, Math.min(1, avg / 100 - unresolved * 0.05))
}

async function generateAlerts(
  caseData: Case,
  results: Map<AgentId, AgentResult>,
  riskScores: RiskScores
): Promise<void> {
  const organizationId = (caseData as Case & { organizationId?: string }).organizationId
  const alerts: Partial<Alert>[] = []
  const vitals = caseData.vitals ?? []
  const latest = vitals[vitals.length - 1]

  if (latest && latest.spo2 < 90) {
    alerts.push({
      caseId: caseData.id,
      patientId: caseData.patientId,
      patientName: caseData.patientName ?? 'Patient',
      type: 'critical_vitals',
      severity: 'critical',
      message: 'Critical hypoxia detected',
      detail: `SpO2 ${latest.spo2}% — immediate assessment required`,
      triggeredBy: 'lab',
    })
  }

  const drugWarnings =
    (results.get('drug')?.rawOutput.warnings as Array<{ severity: string }> | undefined) ?? []
  if (drugWarnings.some((w) => w.severity === 'critical')) {
    alerts.push({
      caseId: caseData.id,
      patientId: caseData.patientId,
      patientName: caseData.patientName ?? 'Patient',
      type: 'drug_interaction',
      severity: 'critical',
      message: 'Critical drug interaction detected',
      detail: 'Review medication list before prescribing',
      triggeredBy: 'drug',
    })
  }

  if (riskScores.deterioration24h > 70) {
    alerts.push({
      caseId: caseData.id,
      patientId: caseData.patientId,
      patientName: caseData.patientName ?? 'Patient',
      type: 'high_risk',
      severity: 'warning',
      message: 'High 24h deterioration risk',
      detail: `Risk score ${riskScores.deterioration24h}%`,
      triggeredBy: 'system',
    })
  }

  alerts.push({
    caseId: caseData.id,
    patientId: caseData.patientId,
    patientName: caseData.patientName ?? 'Patient',
    type: 'pipeline_complete',
    severity: 'info',
    message: 'AI diagnostic pipeline completed',
    detail: 'Review differential diagnosis in case workspace',
    triggeredBy: 'system',
  })

  for (const partial of alerts) {
    await repository.createAlert({
      status: 'active',
      triggeredAt: new Date().toISOString(),
      organizationId,
      ...partial,
    })

    if (organizationId && partial.patientId) {
      const { createEvent } = await import('../services/healthRecordService')
      createEvent({
        patientId: partial.patientId,
        organizationId,
        eventType: 'alert_triggered',
        summary: `Clinical alert: ${partial.message} (severity: ${partial.severity}, triggered by ${partial.triggeredBy})`,
        clinicalData: {
          alertType: partial.type,
          severity: partial.severity,
          message: partial.message,
          detail: partial.detail,
          triggeredBy: partial.triggeredBy,
        },
        caseId: partial.caseId,
        recordedBy: 'system',
      }).catch((err) =>
        logger.warn('Health record event failed: alert_triggered', { err: String(err) })
      )
    }
  }
}

export async function runPipeline(caseId: string, organizationId?: string): Promise<void> {
  // Serialize concurrent runs for the same case so their in-memory blackboard
  // state cannot interleave (Task 1.6).
  return withCaseLock(caseId, () => runPipelineInner(caseId, organizationId))
}

async function runPipelineInner(caseId: string, organizationId?: string): Promise<void> {
  const pipelineStarted = new Date().toISOString()
  await repository.setPipelineJob(caseId, { status: 'running', startedAt: pipelineStarted })

  let pipelineRunId: string | null = null
  // repository.updateCase enforces tenant scoping and THROWS if organizationId
  // is absent. runPipeline may be invoked with organizationId undefined (e.g.
  // background retriggers), so resolve the definitive org from the loaded case
  // and thread it through every updateCase call below — otherwise the first
  // updateCase raises TENANT_ISOLATION_VIOLATION and the whole run fails.
  let resolvedOrgId = organizationId

  try {
    const caseRaw = await repository.getCaseById(caseId, organizationId)
    if (!isCase(caseRaw)) {
      throw new Error(`Case ${caseId} not found`)
    }
    resolvedOrgId =
      organizationId ?? (caseRaw as Case & { organizationId?: string }).organizationId

    const context = await buildContext(caseRaw)

    let existingRun = await repository.getRunningPipelineRunForCase(caseId)
    let board = existingRun
      ? restoreBlackboard(
          caseId,
          existingRun.id,
          (existingRun.blackboardTrace ?? {}) as Parameters<typeof restoreBlackboard>[2]
        )
      : null

    if (!existingRun) {
      const created = await repository.createPipelineRun({
        caseId,
        orchestratorVersion: ORCHESTRATOR_VERSION,
        pipelineMode: 'macs_dx',
        status: 'running',
        startedAt: pipelineStarted,
        blackboardTrace: {},
      })
      existingRun = created
      board = createBlackboard(caseId, created.id)
    } else if (!board) {
      board = createBlackboard(caseId, existingRun.id)
    }

    // ALWAYS (re)seed the agent context. restoreBlackboard only carries prior
    // agent RESULTS from the persisted trace — not agent_context. A run that
    // crashed before its first checkpoint persists an empty trace ({}), so on
    // resume the board would have no agent_context and EVERY agent would fail
    // with "agent_context missing from blackboard", producing an empty
    // differential. Re-seeding is idempotent (reads return the latest value) and
    // does not affect the completed-agent skip set below.
    seedBlackboardContext(board, context)

    pipelineRunId = existingRun.id
    const skipAgents = getCompletedAgentIds(board)

    await repository.updateCase(
      caseId,
      {
        pipelineStatus: 'running',
        agentOutputs: AGENT_IDS.map((agentId) => ({
          agentId,
          status: skipAgents.has(agentId) ? 'complete' : 'running',
          confidence: 0,
          summary: skipAgents.has(agentId) ? 'Resumed from prior run' : 'Processing...',
          rawOutput: {},
          sourcesUsed: [],
          startedAt: pipelineStarted,
        })),
      },
      resolvedOrgId
    )

    const resultsMap = await runRegistryPipeline(board, skipAgents, async () => {
      if (!pipelineRunId) return
      await repository.updatePipelineRun(pipelineRunId, {
        blackboardTrace: serializeBlackboardTrace(board),
      })
    })

    const hypothesis =
      resultsMap.get('hypothesis') ??
      ({
        agentId: 'hypothesis' as const,
        status: 'error' as const,
        confidence: 0,
        summary: 'Failed',
        rawOutput: {},
        sourcesUsed: [],
        durationMs: 0,
      } satisfies AgentResult)
    const lab = resultsMap.get('lab')!
    const temporal = resultsMap.get('temporal')
    const agentResults = AGENT_IDS.map(
      (id) =>
        resultsMap.get(id) ?? {
          agentId: id,
          status: 'error' as const,
          confidence: 0,
          summary: 'Failed',
          rawOutput: {},
          sourcesUsed: [],
          durationMs: 0,
        }
    )

    const rawConflicts = detectConflicts(hypothesis, lab, temporal)
    const debatedConflicts =
      rawConflicts.length > 0 ? await runDebatesForConflicts(rawConflicts, board) : []

    // Apply the arbiter's confidence adjustment to the losing agent's output so
    // the penalty flows into the weighted consensus (Task 1.5).
    for (const debate of debatedConflicts) {
      const { losingAgentId, confidenceAdjustment } = debate
      if (!losingAgentId || !confidenceAdjustment || confidenceAdjustment >= 0) continue
      const loser = resultsMap.get(losingAgentId)
      if (loser && loser.status === 'complete') {
        const adjusted = Math.max(0, loser.confidence * (1 + confidenceAdjustment))
        resultsMap.set(losingAgentId, { ...loser, confidence: Math.round(adjusted) })
      }
    }

    const differential = buildConsensusDifferential(hypothesis, resultsMap, debatedConflicts)
    const riskScores = computeRiskScores(context, differential)
    const agreement = computeAgreement(agentResults, debatedConflicts)
    const agentOutputs = agentResults.map(resultToOutput)

    // ── CRDL adaptive debate threshold (Task 3, scaffold: observe + record) ──
    // The existing conflict debate above (detectConflicts / runDebatesForConflicts)
    // is deliberately left unchanged. Here we derive the case-level Reasoning
    // Divergence Score from the inter-agent agreement and evaluate the per-org
    // adaptive threshold for observability + calibration only — it does not gate
    // the debate (agreement is computed FROM the debate output, so the RDS is only
    // available afterwards). NOTE: computeAgreement returns a 0-1 fraction, so
    // rdsScore = 1 - agreement (0 = perfect agreement, 1 = maximum divergence).
    const rdsScore = 1 - agreement
    const agentsCompleted = agentResults.filter((r) => r.status === 'complete').length
    const crdlDecision = resolvedOrgId
      ? await shouldTriggerDebate(rdsScore, resolvedOrgId)
      : null
    if (crdlDecision) {
      logger.info('CRDL debate gate', {
        caseId,
        orgId: resolvedOrgId,
        rdsScore,
        thresholdUsed: crdlDecision.thresholdUsed,
        isCalibrated: crdlDecision.isCalibrated,
        shouldDebate: crdlDecision.shouldDebate,
      })
    }

    const top = differential[0]
    await repository.updateCase(
      caseId,
      {
        pipelineStatus: 'complete',
        status: 'pending_review',
        agentOutputs,
        differential,
        agentConflicts: debatedConflicts,
        interAgentAgreement: agreement,
      },
      resolvedOrgId
    )

    await repository.updateCase(
      caseId,
      {
        topDiagnosis: top?.diagnosisName,
        topDiagnosisConfidence: top?.confidence,
      },
      resolvedOrgId
    )

    await generateAlerts(caseRaw, resultsMap, riskScores)

    if (pipelineRunId) {
      await repository.updatePipelineRun(pipelineRunId, {
        status: 'complete',
        completedAt: new Date().toISOString(),
        blackboardTrace: serializeBlackboardTrace(board),
      })
    }

    await repository.setPipelineJob(caseId, {
      status: 'complete',
      startedAt: pipelineStarted,
      completedAt: new Date().toISOString(),
    })

    await auditService.log({
      actorId: 'system',
      actionType: 'pipeline_complete',
      entityType: 'case',
      entityId: caseId,
      description: 'Multi-agent pipeline completed successfully',
      organizationId:
        organizationId ??
        (caseRaw as Case & { organizationId?: string }).organizationId,
    })

    logger.info('Pipeline completed', {
      caseId,
      runId: pipelineRunId,
      orchestratorVersion: ORCHESTRATOR_VERSION,
      durationMs: Date.now() - Date.parse(pipelineStarted),
    })

    // Persist RDS + threshold decision for calibration. Fire-and-forget — never
    // awaited on the pipeline critical path (Task 3, scaffold).
    if (resolvedOrgId && crdlDecision) {
      saveRDSAndRecalibrate(
        caseId,
        resolvedOrgId,
        rdsScore,
        crdlDecision.shouldDebate,
        crdlDecision.thresholdUsed,
        agentsCompleted
      ).catch((err: Error) => logger.error('saveRDSAndRecalibrate failed', { err }))
    }
  } catch (error) {
    logger.error('Pipeline failed', {
      caseId,
      error: error instanceof Error ? error.message : String(error),
    })
    // Only scope-update when we resolved an org; otherwise updateCase would
    // throw a second (tenant) error and mask the real failure. setPipelineJob
    // below records the error status regardless (it is not org-scoped).
    if (resolvedOrgId) {
      await repository
        .updateCase(caseId, { pipelineStatus: 'error' }, resolvedOrgId)
        .catch((err) =>
          logger.warn('Failed to mark case pipeline as error', { caseId, err: String(err) })
        )
    }
    if (pipelineRunId) {
      await repository.updatePipelineRun(pipelineRunId, {
        status: 'error',
        completedAt: new Date().toISOString(),
      })
    }
    await repository.setPipelineJob(caseId, {
      status: 'error',
      startedAt: pipelineStarted,
      completedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : 'Pipeline failed',
    })
  }
}
