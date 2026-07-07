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
  LabResult,
  RiskScores,
  Vitals,
} from '../types/case'
import type { Patient } from '../types/patient'
import type { Alert } from '../types/alert'
import { runDrugAgent } from './drugAgent'
import { runEpidemiologicalAgent } from './epidemiologicalAgent'
import { runEvidenceAgent } from './evidenceAgent'
import { runHypothesisAgent } from './hypothesisAgent'
import { runImagingAgent } from './imagingAgent'
import { runLabAgent } from './labAgent'
import { runNlpAgent } from './nlpAgent'
import { runTemporalAgent } from './temporalAgent'
import type { AgentContext, AgentResult, VitalsData } from './types'
import { AGENT_WEIGHTS } from './types'
import * as auditService from '../services/auditService'

function isCase(value: unknown): value is Case {
  return typeof value === 'object' && value !== null && 'id' in value && 'patientId' in value
}

function isPatient(value: unknown): value is Patient {
  return typeof value === 'object' && value !== null && 'id' in value && 'name' in value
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
  const patientRaw = await repository.getPatientById(caseData.patientId)
  const patient = isPatient(patientRaw) ? patientRaw : null
  const allCases = (await repository.listCases()).filter(isCase)
  const pastCases = allCases.filter(
    (c) => c.patientId === caseData.patientId && c.id !== caseData.id
  )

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
    medications: [],
    uploadedDocumentIds: (caseData.uploadedDocuments ?? []).map((d) => d.id),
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

function detectConflicts(
  hypothesis: AgentResult,
  lab: AgentResult
): CaseConflict[] {
  const conflicts: CaseConflict[] = []
  const hypotheses =
    (hypothesis.rawOutput.hypotheses as Array<{ diagnosisName: string; confidence: number }>) ?? []
  const top = hypotheses[0]
  const labScores = (lab.rawOutput.compatibility_scores as Record<string, number>) ?? {}
  const labValues = Object.values(labScores)
  const labAvg = labValues.length > 0 ? labValues.reduce((a, b) => a + b, 0) / labValues.length : 70

  if (top && top.confidence - labAvg > 30) {
    conflicts.push({
      id: `CONF-${Date.now()}-1`,
      agent1Id: 'hypothesis',
      agent2Id: 'lab',
      conflictType: 'confidence_mismatch',
      agent1Claim: `${top.diagnosisName} ranked #1 at ${top.confidence}% confidence`,
      agent2Claim: `Lab compatibility average ${labAvg.toFixed(0)}% suggests weaker support`,
      resolution: 'Reduced final confidence by 10% pending confirmatory tests',
      resolvedByOrchestrator: true,
    })
  }

  return conflicts
}

function buildConsensusDifferential(
  hypothesis: AgentResult,
  results: Map<AgentId, AgentResult>,
  conflicts: CaseConflict[]
): DiagnosisCandidate[] {
  const hypotheses =
    (hypothesis.rawOutput.hypotheses as Array<{
      rank: number
      diagnosisName: string
      icdCode: string
      confidence: number
    }>) ?? []

  const labScore = results.get('lab')?.confidence ?? 50
  const drugScore = Number(results.get('drug')?.rawOutput.safety_score ?? 70)
  const temporalScore = Number(results.get('temporal')?.rawOutput.consistency_score ?? 65)
  const evidenceScore = Number(results.get('evidence')?.rawOutput.support_score ?? 50)
  const imagingScore = results.get('imaging')?.confidence ?? 0
  const epiScore = Number(results.get('epidemiological')?.rawOutput.prior_adjustment_score ?? 50)

  const agentScores: Record<string, number> = {
    lab: labScore,
    drug: drugScore,
    temporal: temporalScore,
    evidence: evidenceScore,
    imaging: imagingScore,
    epidemiological: epiScore,
  }

  const agentWeights: Record<string, number> = { ...AGENT_WEIGHTS }
  const conflictPenalty = conflicts.length > 0 ? 0.1 : 0

  return hypotheses.slice(0, 5).map((h, index) => {
    const weighted =
      h.confidence * AGENT_WEIGHTS.hypothesis +
      labScore * AGENT_WEIGHTS.lab +
      evidenceScore * AGENT_WEIGHTS.evidence +
      temporalScore * AGENT_WEIGHTS.temporal +
      drugScore * AGENT_WEIGHTS.drug +
      imagingScore * AGENT_WEIGHTS.imaging +
      epiScore * AGENT_WEIGHTS.epidemiological

    let finalConfidence = Math.min(0.95, weighted / 100)
    if (conflicts.length > 0) finalConfidence = Math.max(0.1, finalConfidence - conflictPenalty)

    const consensusComputation: ConsensusComputation = {
      agentScores: { ...agentScores, hypothesis: h.confidence },
      agentWeights,
      weightedSum: weighted,
      conflictPenalty,
    }

    return {
      id: `DIAG-${Date.now()}-${index + 1}`,
      rank: index + 1,
      diagnosisName: h.diagnosisName,
      icdCode: h.icdCode,
      confidence: Math.round(finalConfidence * 100) / 100,
      supportingEvidence: [],
      contradictingFactors: [],
      drugWarnings: [],
      recommendedTests: ['Confirmatory workup as clinically indicated'],
      doctorDecision: 'pending',
      agentAgreementScore: Math.max(0.5, 1 - conflicts.length * 0.15),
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
  return Math.max(0.4, Math.min(1, avg / 100 - conflicts.length * 0.05))
}

async function generateAlerts(
  caseData: Case,
  results: Map<AgentId, AgentResult>,
  riskScores: RiskScores
): Promise<void> {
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
      ...partial,
    })
  }
}

export async function runPipeline(caseId: string): Promise<void> {
  const pipelineStarted = new Date().toISOString()
  await repository.setPipelineJob(caseId, { status: 'running', startedAt: pipelineStarted })

  try {
    const caseRaw = await repository.getCaseById(caseId)
    if (!isCase(caseRaw)) {
      throw new Error(`Case ${caseId} not found`)
    }

    const context = await buildContext(caseRaw)
    await repository.updateCase(caseId, {
      pipelineStatus: 'running',
      agentOutputs: AGENT_IDS.map((agentId) => ({
        agentId,
        status: 'running',
        confidence: 0,
        summary: 'Processing...',
        rawOutput: {},
        sourcesUsed: [],
        startedAt: pipelineStarted,
      })),
    })

    // Round 1 — NLP first, then parallel agents, then dependent agents
    const nlp = await runNlpAgent(context)
    const [hypothesisSettled, labSettled, temporalSettled, epiSettled] = await Promise.allSettled([
      runHypothesisAgent(context, nlp),
      runLabAgent(context, null),
      runTemporalAgent(context),
      runEpidemiologicalAgent(context),
    ])

    const hypothesis =
      hypothesisSettled.status === 'fulfilled'
        ? hypothesisSettled.value
        : { agentId: 'hypothesis' as const, status: 'error' as const, confidence: 0, summary: 'Failed', rawOutput: {}, sourcesUsed: [], durationMs: 0, errorMessage: 'Agent failed' }
    const lab =
      labSettled.status === 'fulfilled'
        ? labSettled.value
        : { agentId: 'lab' as const, status: 'error' as const, confidence: 0, summary: 'Failed', rawOutput: {}, sourcesUsed: [], durationMs: 0 }
    const temporal =
      temporalSettled.status === 'fulfilled'
        ? temporalSettled.value
        : { agentId: 'temporal' as const, status: 'error' as const, confidence: 0, summary: 'Failed', rawOutput: {}, sourcesUsed: [], durationMs: 0 }
    const epi =
      epiSettled.status === 'fulfilled'
        ? epiSettled.value
        : { agentId: 'epidemiological' as const, status: 'error' as const, confidence: 0, summary: 'Failed', rawOutput: {}, sourcesUsed: [], durationMs: 0 }

    const [drugSettled, evidenceSettled, imagingSettled] = await Promise.allSettled([
      runDrugAgent(context, hypothesis),
      runEvidenceAgent(context, hypothesis),
      runImagingAgent(context, hypothesis),
    ])

    const drug = drugSettled.status === 'fulfilled' ? drugSettled.value : { agentId: 'drug' as const, status: 'error' as const, confidence: 0, summary: 'Failed', rawOutput: {}, sourcesUsed: [], durationMs: 0 }
    const evidence = evidenceSettled.status === 'fulfilled' ? evidenceSettled.value : { agentId: 'evidence' as const, status: 'error' as const, confidence: 0, summary: 'Failed', rawOutput: {}, sourcesUsed: [], durationMs: 0 }
    const imaging = imagingSettled.status === 'fulfilled' ? imagingSettled.value : { agentId: 'imaging' as const, status: 'error' as const, confidence: 0, summary: 'Failed', rawOutput: {}, sourcesUsed: [], durationMs: 0 }

    const agentResults: AgentResult[] = [nlp, hypothesis, lab, drug, temporal, evidence, imaging, epi]
    const resultsMap = new Map(agentResults.map((r) => [r.agentId, r]))

    // Round 2 — conflict detection
    const conflicts = detectConflicts(hypothesis, lab)

    // Round 3 — weighted consensus
    const differential = buildConsensusDifferential(hypothesis, resultsMap, conflicts)
    const riskScores = computeRiskScores(context, differential)
    const agreement = computeAgreement(agentResults, conflicts)
    const agentOutputs = agentResults.map(resultToOutput)

    const top = differential[0]
    await repository.updateCase(caseId, {
      pipelineStatus: 'complete',
      status: 'pending_review',
      agentOutputs,
      differential,
      conflicts,
      interAgentAgreementScore: agreement,
      riskScores,
    })

    const listItems = await repository.listCaseListItems()
    const listItem = listItems.find((item) => (item as { id?: string }).id === caseId) as
      | Record<string, unknown>
      | undefined
    if (listItem) {
      await repository.updateCase(caseId, {
        topDiagnosis: top?.diagnosisName,
        topDiagnosisConfidence: top?.confidence,
      })
    }

    await generateAlerts(caseRaw, resultsMap, riskScores)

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
    })

    logger.info('Pipeline completed', { caseId, durationMs: Date.now() - Date.parse(pipelineStarted) })
  } catch (error) {
    logger.error('Pipeline failed', {
      caseId,
      error: error instanceof Error ? error.message : String(error),
    })
    await repository.updateCase(caseId, { pipelineStatus: 'error' })
    await repository.setPipelineJob(caseId, {
      status: 'error',
      startedAt: pipelineStarted,
      completedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : 'Pipeline failed',
    })
  }
}
