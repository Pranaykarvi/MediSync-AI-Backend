import { describe, it, expect, vi, beforeEach } from 'vitest'

const ORG = '00000000-0000-0000-0000-000000000001'
const CASE_ID = '20000000-0000-0000-0000-000000000001'
const APPT_ID = '30000000-0000-0000-0000-000000000001'
const PATIENT_ID = '10000000-0000-0000-0000-000000000001'
const DOCTOR_ID = 'user_mock_doctor_1'

const repoMock = vi.hoisted(() => ({
  getCaseById: vi.fn(),
  getPatientById: vi.fn(),
  listAlerts: vi.fn(),
  getTelemedicineSessionById: vi.fn(),
  updateTelemedicineSession: vi.fn(),
  listCases: vi.fn().mockResolvedValue([]),
  listPatients: vi.fn().mockResolvedValue([]),
  getPatientByAbhaId: vi.fn().mockResolvedValue(null),
  setPipelineJob: vi.fn().mockResolvedValue(undefined),
  updateCase: vi.fn(),
}))
const auditLogMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const sendSMSMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))

vi.mock('../db/repository', () => ({ repository: repoMock }))
vi.mock('../services/auditService', () => ({ log: auditLogMock }))
vi.mock('../agents/orchestrator', () => ({ runPipeline: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../services/notificationService', () => ({
  sendSMS: sendSMSMock,
  sendEmail: vi.fn(),
  notifyDoctorCriticalAlert: vi.fn(),
}))

import { cancelAppointmentHandler } from '../voice/handlers/cancelAppointment'
import { sendConfirmationSMSHandler } from '../voice/handlers/sendConfirmationSMS'
import { getDifferentialHandler } from '../voice/handlers/getDifferential'
import { getLabResultsHandler } from '../voice/handlers/getLabResults'
import { getActiveAlertsHandler } from '../voice/handlers/getActiveAlerts'
import { lookupPatientByNameHandler } from '../voice/handlers/lookupPatientByName'
import { getEvidenceSummaryHandler } from '../voice/handlers/getEvidenceSummary'
import { triggerPipelineReanalysisHandler } from '../voice/handlers/triggerPipelineReanalysis'
import { getAgentConsensusDetailHandler } from '../voice/handlers/getAgentConsensusDetail'
import { assertToolAccess, isToolAllowedForPersona } from '../voice/tools'
import type { SessionContext } from '../voice/types'

const doctorCtx: SessionContext = {
  sessionId: 'sess-1',
  organizationId: ORG,
  actorId: DOCTOR_ID,
  language: 'en-IN',
  channel: 'web_session',
}

const setuCtx: SessionContext = {
  sessionId: 'sess-2',
  organizationId: ORG,
  actorId: 'voice_agent_setu',
  language: 'en-IN',
  channel: 'phone',
}

const assignedCase = (overrides: Record<string, unknown> = {}) => ({
  id: CASE_ID,
  patientId: PATIENT_ID,
  assignedDoctorId: DOCTOR_ID,
  organizationId: ORG,
  pipelineStatus: 'complete',
  differential: [
    {
      id: 'DIAG-1',
      rank: 1,
      diagnosisName: 'Dengue fever',
      icdCode: '1D20',
      confidence: 0.81,
      agentAgreementScore: 0.9,
      doctorDecision: 'pending',
      supportingEvidence: [{ excerpt: 'NS1 antigen positive with thrombocytopenia' }],
      contradictingFactors: ['No rash observed'],
      recommendedTests: ['Dengue IgM/IgG', 'Repeat CBC', 'LFT'],
    },
  ],
  labResults: [
    {
      id: 'LAB-1',
      name: 'Platelet count',
      value: 42000,
      unit: '/µL',
      referenceMin: 150000,
      referenceMax: 450000,
      status: 'critical',
    },
    {
      id: 'LAB-2',
      name: 'Haemoglobin',
      value: 12.9,
      unit: 'g/dL',
      referenceMin: 12,
      referenceMax: 16,
      status: 'normal',
    },
    {
      id: 'LAB-3',
      name: 'ALT',
      value: 92,
      unit: 'U/L',
      referenceMin: 7,
      referenceMax: 56,
      status: 'high',
    },
  ],
  ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
  repoMock.getCaseById.mockResolvedValue(assignedCase())
  repoMock.listAlerts.mockResolvedValue([])
})

describe('cancelAppointment', () => {
  it('refuses without patient confirmation', async () => {
    const result = await cancelAppointmentHandler(
      { appointmentId: APPT_ID, reason: 'test', patientConfirmed: false },
      setuCtx
    )
    expect(result).toContain('confirmation is required')
    expect(repoMock.updateTelemedicineSession).not.toHaveBeenCalled()
  })

  it('cancels a scheduled appointment, audits, and confirms verbally', async () => {
    repoMock.getTelemedicineSessionById.mockResolvedValue({
      id: APPT_ID,
      status: 'scheduled',
      scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
      patientId: PATIENT_ID,
      doctorName: 'Dr. Mehta',
    })
    repoMock.updateTelemedicineSession.mockResolvedValue({
      id: APPT_ID,
      status: 'cancelled',
      scheduledAt: new Date().toISOString(),
    })

    const result = await cancelAppointmentHandler(
      { appointmentId: APPT_ID, reason: 'travelling that week', patientConfirmed: true },
      setuCtx
    )

    expect(result).toContain('cancelled successfully')
    expect(repoMock.updateTelemedicineSession).toHaveBeenCalledWith(
      APPT_ID,
      expect.objectContaining({ status: 'cancelled' }),
      ORG
    )
    expect(auditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'appointment_cancelled', organizationId: ORG })
    )
  })

  it('refuses to cancel an already-cancelled appointment', async () => {
    repoMock.getTelemedicineSessionById.mockResolvedValue({
      id: APPT_ID,
      status: 'cancelled',
      scheduledAt: new Date().toISOString(),
    })
    const result = await cancelAppointmentHandler(
      { appointmentId: APPT_ID, reason: 'test', patientConfirmed: true },
      setuCtx
    )
    expect(result).toContain('already marked as cancelled')
    expect(repoMock.updateTelemedicineSession).not.toHaveBeenCalled()
  })
})

describe('sendConfirmationSMS', () => {
  const input = {
    patientId: PATIENT_ID,
    messageType: 'booking' as const,
    appointmentDetails: {
      doctorName: 'Dr. Mehta',
      specialty: 'Rheumatology',
      date: 'Tuesday, 15 July',
      time: '10:30 AM',
    },
  }

  it('sends the SMS to the registered contact and audits', async () => {
    repoMock.getPatientById.mockResolvedValue({ name: 'Asha', contact: '+911234567890' })
    const result = await sendConfirmationSMSHandler(input, setuCtx)
    expect(result).toContain('Confirmation SMS sent')
    expect(sendSMSMock).toHaveBeenCalledWith(
      '+911234567890',
      expect.stringContaining('Dr. Mehta')
    )
    expect(auditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'sms_sent' })
    )
  })

  it('degrades gracefully when the patient is missing', async () => {
    repoMock.getPatientById.mockResolvedValue(null)
    const result = await sendConfirmationSMSHandler(input, setuCtx)
    expect(result).toContain('unable to find the patient record')
    expect(sendSMSMock).not.toHaveBeenCalled()
  })

  it('degrades gracefully when no phone number is registered', async () => {
    repoMock.getPatientById.mockResolvedValue({ name: 'Asha', contact: '' })
    const result = await sendConfirmationSMSHandler(input, setuCtx)
    expect(result).toContain('No phone number is registered')
  })

  it('never throws when the SMS send fails', async () => {
    repoMock.getPatientById.mockResolvedValue({ name: 'Asha', contact: '+911234567890' })
    sendSMSMock.mockRejectedValueOnce(new Error('twilio down'))
    const result = await sendConfirmationSMSHandler(input, setuCtx)
    expect(result).toContain('unable to send the SMS')
  })
})

describe('getDifferential', () => {
  it('returns a voice summary ending with the advisory statement', async () => {
    const result = await getDifferentialHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('Dengue fever')
    expect(result).toContain('Confidence 81%')
    expect(result).toContain(
      'This is advisory information to support your clinical judgment. The treatment decision rests entirely with you.'
    )
    expect(auditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'differential_accessed_via_voice' })
    )
  })

  it('rejects access to an unassigned case and audits the attempt', async () => {
    repoMock.getCaseById.mockResolvedValue(assignedCase({ assignedDoctorId: 'someone_else' }))
    const result = await getDifferentialHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('assigned to a different physician')
    expect(auditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'unauthorized_differential_access_attempt' })
    )
  })

  it('reports when the pipeline is still running', async () => {
    repoMock.getCaseById.mockResolvedValue(assignedCase({ pipelineStatus: 'running' }))
    const result = await getDifferentialHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('still running')
  })
})

describe('getLabResults', () => {
  it('reads critical values first and ends with the advisory statement', async () => {
    const result = await getLabResultsHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result.indexOf('Critical values')).toBeGreaterThan(-1)
    expect(result.indexOf('Critical values')).toBeLessThan(result.indexOf('Abnormal values'))
    expect(result).toContain('Platelet count')
    expect(result).toContain(
      'This is advisory information to support your clinical judgment. The treatment decision rests entirely with you.'
    )
    expect(auditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'lab_results_accessed_via_voice' })
    )
  })

  it('reports no results when the case has none', async () => {
    repoMock.getCaseById.mockResolvedValue(assignedCase({ labResults: [] }))
    const result = await getLabResultsHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('No lab results are available')
  })
})

describe('getActiveAlerts', () => {
  it('reports no active alerts when there are none', async () => {
    const result = await getActiveAlertsHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('no active alerts')
  })

  it('sorts critical first with human-readable trigger times', async () => {
    repoMock.listAlerts.mockResolvedValue([
      {
        id: 'A-1',
        severity: 'warning',
        message: 'High deterioration risk',
        detail: 'Risk score 72%',
        triggeredBy: 'system',
        triggeredAt: new Date(Date.now() - 5 * 60_000).toISOString(),
        status: 'active',
      },
      {
        id: 'A-2',
        severity: 'critical',
        message: 'Critical hypoxia detected',
        detail: 'SpO2 82%',
        triggeredBy: 'lab',
        triggeredAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
        status: 'active',
      },
    ])

    const result = await getActiveAlertsHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('1 critical alert')
    expect(result.indexOf('CRITICAL')).toBeLessThan(result.indexOf('WARNING'))
    expect(result).toContain('Lab Agent')
    expect(result).toContain('3 hours ago')
    expect(result).toContain('5 minutes ago')
    expect(auditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'alerts_accessed_via_voice' })
    )
  })
})

describe('RBAC scoping for the new tools', () => {
  it('Setu can call the new appointment tools; other personas cannot', () => {
    expect(isToolAllowedForPersona('appointment_taker', 'cancelAppointment')).toBe(true)
    expect(isToolAllowedForPersona('appointment_taker', 'sendConfirmationSMS')).toBe(true)
    for (const persona of ['patient_intake', 'doctor_dictation', 'doctor_line'] as const) {
      expect(() => assertToolAccess(persona, 'cancelAppointment')).toThrow()
      expect(() => assertToolAccess(persona, 'sendConfirmationSMS')).toThrow()
    }
  })

  it('Doctor Line can call the new clinical tools; other personas cannot', () => {
    for (const tool of ['getDifferential', 'getLabResults', 'getActiveAlerts'] as const) {
      expect(isToolAllowedForPersona('doctor_line', tool)).toBe(true)
      for (const persona of ['patient_intake', 'doctor_dictation', 'appointment_taker'] as const) {
        expect(() => assertToolAccess(persona, tool)).toThrow()
      }
    }
  })

  it('existing tools remain registered', () => {
    for (const tool of [
      'checkAvailability',
      'bookAppointment',
      'rescheduleAppointment',
      'sendConfirmation',
      'findAvailableSpecialist',
    ] as const) {
      expect(isToolAllowedForPersona('appointment_taker', tool)).toBe(true)
    }
    for (const tool of [
      'getAssignedPatientSummary',
      'consultOnTreatment',
      'getMyPatientsSummary',
    ] as const) {
      expect(isToolAllowedForPersona('doctor_line', tool)).toBe(true)
    }
  })
})

// ── lookupPatientByName ──────────────────────────────────

describe('lookupPatientByName', () => {
  it('returns error for name shorter than 2 chars', async () => {
    const result = await lookupPatientByNameHandler({ name: 'A' }, setuCtx)
    expect(result).toContain('need at least a name')
    expect(repoMock.listPatients).not.toHaveBeenCalled()
  })

  it('returns not-found message with new-patient offer for unknown name', async () => {
    repoMock.listPatients.mockResolvedValue([])
    const result = await lookupPatientByNameHandler({ name: 'Zxyzxyzxyz Nonexistent' }, setuCtx)
    expect(result).toContain('could not find')
    expect(result).toContain('new patient')
    expect(auditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'patient_name_search_via_voice' })
    )
  })

  it('returns a single-match confirmation with demographics', async () => {
    repoMock.listPatients.mockResolvedValue([
      {
        id: PATIENT_ID,
        name: 'Rajesh Kumar',
        dateOfBirth: '1975-03-12',
        gender: 'male',
        chronicConditions: ['Type 2 Diabetes'],
        abhaId: 'ABHA-1',
        age: 51,
      },
    ])
    const result = await lookupPatientByNameHandler({ name: 'Rajesh Kumar' }, setuCtx)
    expect(result).toContain('Found one patient: Rajesh Kumar')
    expect(result).toContain('Type 2 Diabetes')
    expect(result).toContain('Shall I proceed with booking')
  })

  it('reads out numbered options for multiple matches', async () => {
    repoMock.listPatients.mockResolvedValue([
      { id: 'p1', name: 'Rajesh Kumar', dateOfBirth: '1975-03-12', age: 51 },
      { id: 'p2', name: 'Rajesh Kumaran', dateOfBirth: '1988-11-02', age: 37 },
    ])
    const result = await lookupPatientByNameHandler({ name: 'Rajesh' }, setuCtx)
    expect(result).toContain('found 2 patients')
    expect(result).toContain('Option 1:')
    expect(result).toContain('Option 2:')
    expect(result).toContain('Which number matches your patient?')
  })

  it('narrows multiple matches to one with date of birth', async () => {
    repoMock.listPatients.mockResolvedValue([
      { id: 'p1', name: 'Rajesh Kumar', dateOfBirth: '1975-03-12', age: 51 },
      { id: 'p2', name: 'Rajesh Kumaran', dateOfBirth: '1988-11-02', age: 37 },
    ])
    const result = await lookupPatientByNameHandler(
      { name: 'Rajesh', dateOfBirth: '1988-11-02' },
      setuCtx
    )
    expect(result).toContain('Found one patient: Rajesh Kumaran')
  })

  it('uses exact ABHA lookup before name search', async () => {
    repoMock.getPatientByAbhaId.mockResolvedValue({
      id: PATIENT_ID,
      name: 'Asha Devi',
      dateOfBirth: '1990-01-15',
      age: 36,
    })
    const result = await lookupPatientByNameHandler(
      { name: 'Asha', abhaId: 'ABHA-42' },
      setuCtx
    )
    expect(result).toContain('Found one patient: Asha Devi')
    expect(repoMock.getPatientByAbhaId).toHaveBeenCalledWith('ABHA-42', ORG)
    expect(repoMock.listPatients).not.toHaveBeenCalled()
  })

  it('RBAC: doctor_line cannot call lookupPatientByName; appointment_taker can', () => {
    expect(isToolAllowedForPersona('doctor_line', 'lookupPatientByName')).toBe(false)
    expect(isToolAllowedForPersona('appointment_taker', 'lookupPatientByName')).toBe(true)
  })
})

// ── getEvidenceSummary ───────────────────────────────────

const evidenceAgentOutput = {
  agentId: 'evidence',
  status: 'complete',
  confidence: 76,
  summary: 'Retrieved 2 evidence item(s) for top hypotheses',
  rawOutput: {
    evidence_by_diagnosis: {
      'Dengue fever': [
        {
          source: 'WHO dengue management guidelines 2023',
          sourceType: 'guideline',
          qualityLevel: 'high',
          excerpt: 'Platelet transfusion is indicated only below 10,000 or with active bleeding.',
        },
        {
          source: 'Indian J Med Res 2019',
          sourceType: 'literature',
          qualityLevel: 'medium',
          excerpt: 'NS1 antigen sensitivity peaks in the first five days of fever.',
        },
      ],
    },
  },
}

describe('getEvidenceSummary', () => {
  it('summarizes evidence highest-quality first and ends with the advisory statement', async () => {
    repoMock.getCaseById.mockResolvedValue(
      assignedCase({ agentOutputs: [evidenceAgentOutput] })
    )
    const result = await getEvidenceSummaryHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('WHO dengue management guidelines 2023')
    expect(result.indexOf('high-quality evidence')).toBeLessThan(
      result.indexOf('moderate evidence')
    )
    expect(result).toContain(
      'This is advisory information to support your clinical judgment. The treatment decision rests entirely with you.'
    )
    expect(auditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'evidence_summary_accessed_via_voice' })
    )
  })

  it('rejects an unassigned case', async () => {
    repoMock.getCaseById.mockResolvedValue(assignedCase({ assignedDoctorId: 'someone_else' }))
    const result = await getEvidenceSummaryHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('assigned to a different physician')
  })

  it('handles missing evidence agent output gracefully', async () => {
    repoMock.getCaseById.mockResolvedValue(assignedCase({ agentOutputs: [] }))
    const result = await getEvidenceSummaryHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('has not run for this case yet')
  })

  it('falls back to the agent summary when no structured items exist', async () => {
    repoMock.getCaseById.mockResolvedValue(
      assignedCase({
        agentOutputs: [{ ...evidenceAgentOutput, rawOutput: {} }],
      })
    )
    const result = await getEvidenceSummaryHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('Retrieved 2 evidence item(s)')
    expect(result).toContain('advisory information')
  })

  it('RBAC: appointment_taker cannot call getEvidenceSummary', () => {
    expect(isToolAllowedForPersona('appointment_taker', 'getEvidenceSummary')).toBe(false)
    expect(() => assertToolAccess('appointment_taker', 'getEvidenceSummary')).toThrow()
  })
})

// ── triggerPipelineReanalysis ────────────────────────────

describe('triggerPipelineReanalysis', () => {
  it('blocks trigger if the pipeline is already running', async () => {
    repoMock.getCaseById.mockResolvedValue(assignedCase({ pipelineStatus: 'running' }))
    const result = await triggerPipelineReanalysisHandler(
      { caseId: CASE_ID, reason: 'test' },
      doctorCtx
    )
    expect(result).toContain('already running')
  })

  it('enforces the 2-minute rate limit', async () => {
    repoMock.getCaseById.mockResolvedValue(
      assignedCase({
        pipelineStatus: 'complete',
        pipelineStartedAt: new Date(Date.now() - 30_000).toISOString(),
      })
    )
    const result = await triggerPipelineReanalysisHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('Please wait')
    expect(result).toContain('seconds')
  })

  it('starts the re-analysis, audits, and confirms asynchronously', async () => {
    repoMock.getCaseById.mockResolvedValue(
      assignedCase({
        pipelineStatus: 'complete',
        pipelineStartedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      })
    )
    repoMock.updateCase.mockResolvedValue(assignedCase())
    const result = await triggerPipelineReanalysisHandler(
      { caseId: CASE_ID, reason: 'new lab results added' },
      doctorCtx
    )
    expect(result).toContain('Re-analysis started')
    expect(result).toContain('eight agents')
    expect(auditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'pipeline_reanalysis_triggered_via_voice' })
    )
  })

  it('rejects an unassigned case', async () => {
    repoMock.getCaseById.mockResolvedValue(assignedCase({ assignedDoctorId: 'someone_else' }))
    const result = await triggerPipelineReanalysisHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('assigned to a different physician')
  })

  it('RBAC: appointment_taker cannot trigger, doctor_line can', () => {
    expect(isToolAllowedForPersona('appointment_taker', 'triggerPipelineReanalysis')).toBe(false)
    expect(isToolAllowedForPersona('doctor_line', 'triggerPipelineReanalysis')).toBe(true)
  })
})

// ── getAgentConsensusDetail ──────────────────────────────

const consensusCase = () =>
  assignedCase({
    interAgentAgreement: 0.712,
    agentOutputs: [
      { agentId: 'hypothesis', status: 'complete', confidence: 72, summary: 'Dengue fever ranked first', durationMs: 4200 },
      { agentId: 'lab', status: 'complete', confidence: 68, summary: 'Thrombocytopenia consistent with dengue fever', durationMs: 3100 },
      { agentId: 'imaging', status: 'error', confidence: 0, summary: 'Failed' },
    ],
    agentConflicts: [
      {
        id: 'CONF-1',
        agent1Id: 'lab',
        agent2Id: 'temporal',
        conflictType: 'severity_disagreement',
        agent1Claim: 'Labs suggest severe dengue fever',
        agent2Claim: 'Timeline suggests early-phase illness',
        resolution: 'Weighted toward lab evidence',
        resolvedByOrchestrator: true,
      },
    ],
  })

describe('getAgentConsensusDetail', () => {
  it('reports consensus score, per-agent confidence, and conflicts with the advisory statement', async () => {
    repoMock.getCaseById.mockResolvedValue(consensusCase())
    const result = await getAgentConsensusDetailHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('71%')
    expect(result).toContain('moderate agreement')
    expect(result).toContain('2 of 3 agents completed successfully')
    expect(result).toContain('Hypothesis Agent: 72% confidence')
    expect(result).toContain('Imaging Agent')
    expect(result).toContain('Lab Correlation Agent versus Temporal History Agent')
    expect(result).toContain('Resolved by orchestrator')
    expect(result).toContain(
      'This is advisory information to support your clinical judgment. The treatment decision rests entirely with you.'
    )
    expect(auditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'agent_consensus_accessed_via_voice' })
    )
  })

  it('rejects an unassigned case', async () => {
    repoMock.getCaseById.mockResolvedValue(assignedCase({ assignedDoctorId: 'someone_else' }))
    const result = await getAgentConsensusDetailHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('assigned to a different physician')
  })

  it('handles no agent outputs gracefully', async () => {
    repoMock.getCaseById.mockResolvedValue(assignedCase({ agentOutputs: [] }))
    const result = await getAgentConsensusDetailHandler({ caseId: CASE_ID }, doctorCtx)
    expect(result).toContain('No agent outputs are available')
  })

  it('focuses conflicts and supporters on a specific diagnosis', async () => {
    repoMock.getCaseById.mockResolvedValue(consensusCase())
    const result = await getAgentConsensusDetailHandler(
      { caseId: CASE_ID, focusDiagnosis: 'dengue fever' },
      doctorCtx
    )
    expect(result).toContain('severity_disagreement')
    expect(result).toContain('Agents that specifically referenced dengue fever')
  })

  it('RBAC: patient_intake cannot call it, doctor_line can', () => {
    expect(isToolAllowedForPersona('patient_intake', 'getAgentConsensusDetail')).toBe(false)
    expect(isToolAllowedForPersona('doctor_line', 'getAgentConsensusDetail')).toBe(true)
  })
})
