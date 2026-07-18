import { describe, it, expect, vi, beforeEach } from 'vitest'
import { AppError } from '../middleware/errorHandler'

const ORG = '550e8400-e29b-41d4-a716-446655440000'

const repoMock = vi.hoisted(() => ({
  listPatients: vi.fn().mockResolvedValue([]),
  getPatientById: vi.fn().mockResolvedValue({ id: 'p1', name: 'Pt' }),
  getPatientByAbhaId: vi.fn().mockResolvedValue(null),
  createPatient: vi.fn().mockResolvedValue({ id: 'p1', name: 'Pt' }),
  updatePatient: vi.fn().mockResolvedValue({ id: 'p1', name: 'Pt' }),
  listCaseListItems: vi.fn().mockResolvedValue([]),
  listCases: vi.fn().mockResolvedValue([]),
  getCaseById: vi.fn().mockResolvedValue({ id: 'c1', patientId: 'p1' }),
  listAlerts: vi.fn().mockResolvedValue([]),
  getAlertById: vi.fn().mockResolvedValue({ id: 'a1', severity: 'info' }),
  updateAlert: vi.fn().mockResolvedValue({ id: 'a1', severity: 'info' }),
  listPrescriptions: vi.fn().mockResolvedValue([]),
  getAnalytics: vi.fn().mockResolvedValue({
    accuracy: [],
    calibration: [],
    agentDisagreement: [],
    caseVolume: [],
    conditions: [],
    summary: {},
  }),
  listAudit: vi.fn().mockResolvedValue([]),
  writeAudit: vi.fn().mockResolvedValue({}),
  listResearchExports: vi.fn().mockResolvedValue([]),
  createResearchExport: vi.fn().mockResolvedValue({ id: 'e1', status: 'processing' }),
  listDocumentEmbeddings: vi.fn().mockResolvedValue([]),
  listPatientConversationMemory: vi.fn().mockResolvedValue([]),
  listBeds: vi.fn().mockResolvedValue([]),
  listTelemedicineSessions: vi.fn().mockResolvedValue([]),
  listUsers: vi.fn().mockResolvedValue([]),
  listOrganizationMembers: vi.fn().mockResolvedValue([]),
  getCommunityHealth: vi
    .fn()
    .mockResolvedValue({ patients: [], homeVisits: [], referrals: [] }),
}))

vi.mock('../db/repository', () => ({ repository: repoMock }))
vi.mock('../config/pinecone', () => ({
  getPineconeIndex: () => null,
  isPineconeConfigured: false,
}))
vi.mock('../services/embeddingService', () => ({
  embedTexts: vi.fn().mockResolvedValue([[0.1]]),
  embedText: vi.fn().mockResolvedValue([0.1]),
  getEmbeddingModelName: () => 'test-model',
}))

import * as patientService from '../services/patientService'
import * as caseService from '../services/caseService'
import * as alertService from '../services/alertService'
import * as prescriptionService from '../services/prescriptionService'
import * as analyticsService from '../services/analyticsService'
import * as auditService from '../services/auditService'
import * as researchService from '../services/researchService'
import * as vaultService from '../services/vaultService'
import { requireOrganizationId } from '../lib/requireOrganizationId'

const VIOLATION = /TENANT_ISOLATION_VIOLATION/

describe('requireOrganizationId', () => {
  it('throws on undefined / null / empty / placeholder / non-UUID', () => {
    for (const bad of [undefined, null, '', '   ', 'org-default', 'not-a-uuid', '12345']) {
      expect(() => requireOrganizationId(bad as string | undefined)).toThrow(VIOLATION)
    }
  })

  it('throws an AppError with 403 status', () => {
    try {
      requireOrganizationId(undefined)
      expect.fail('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(AppError)
      expect((e as AppError).statusCode).toBe(403)
    }
  })

  it('returns a valid UUID unchanged', () => {
    expect(requireOrganizationId(ORG)).toBe(ORG)
  })
})

describe('service functions WITHOUT organizationId throw TENANT_ISOLATION_VIOLATION', () => {
  beforeEach(() => vi.clearAllMocks())

  const casesWithoutOrg: Array<[string, () => Promise<unknown>]> = [
    ['patientService.listPatients', () => patientService.listPatients({})],
    ['patientService.getPatient', () => patientService.getPatient('p1')],
    ['patientService.createPatient', () => patientService.createPatient({ name: 'X' })],
    ['patientService.getPatientCases', () => patientService.getPatientCases('p1')],
    ['caseService.listCases', () => caseService.listCases({})],
    ['caseService.getCase', () => caseService.getCase('c1')],
    ['alertService.listAlerts', () => alertService.listAlerts({})],
    ['alertService.getAlert', () => alertService.getAlert('a1')],
    ['prescriptionService.listPrescriptions', () => prescriptionService.listPrescriptions({})],
    ['analyticsService.getAnalyticsSummary', () => analyticsService.getAnalyticsSummary()],
    ['analyticsService.getDiagnosticAccuracy', () => analyticsService.getDiagnosticAccuracy()],
    ['analyticsService.getConfidenceCalibration', () => analyticsService.getConfidenceCalibration()],
    ['analyticsService.getCaseVolume', () => analyticsService.getCaseVolume()],
    ['analyticsService.getTopConditions', () => analyticsService.getTopConditions()],
    ['analyticsService.getAgentDisagreement', () => analyticsService.getAgentDisagreement()],
    ['analyticsService.getOverrideAnalysis', () => analyticsService.getOverrideAnalysis()],
    ['auditService.listAudit', () => auditService.listAudit({})],
    ['researchService.listExports', () => researchService.listExports()],
    [
      'vaultService.getPatientVaultOverview',
      () => vaultService.getPatientVaultOverview('p1', '', ''),
    ],
    [
      'vaultService.indexDocument',
      () =>
        vaultService.indexDocument({
          documentId: 'd1',
          organizationId: '',
          patientId: 'p1',
          fileName: 'f.pdf',
          fileType: 'pdf',
          ocrText: 'text',
        }),
    ],
  ]

  for (const [name, fn] of casesWithoutOrg) {
    it(`${name} throws without organizationId`, async () => {
      await expect(fn()).rejects.toThrow(VIOLATION)
    })
  }
})

describe('service functions WITH a real org UUID succeed', () => {
  beforeEach(() => vi.clearAllMocks())

  it('patientService.listPatients returns data', async () => {
    await expect(patientService.listPatients({ organizationId: ORG })).resolves.toEqual([])
    expect(repoMock.listPatients).toHaveBeenCalledWith({ organizationId: ORG })
  })

  it('patientService.getPatient returns the patient', async () => {
    await expect(patientService.getPatient('p1', ORG)).resolves.toMatchObject({ name: 'Pt' })
    expect(repoMock.getPatientById).toHaveBeenCalledWith('p1', ORG)
  })

  it('patientService.createPatient inserts with organizationId', async () => {
    await patientService.createPatient({ name: 'X', organizationId: ORG })
    const inserted = repoMock.createPatient.mock.calls[0]![0] as { organizationId?: string }
    expect(inserted.organizationId).toBe(ORG)
  })

  it('caseService.listCases resolves', async () => {
    await expect(caseService.listCases({ organizationId: ORG })).resolves.toEqual([])
  })

  it('alertService.listAlerts resolves', async () => {
    await expect(alertService.listAlerts({ organizationId: ORG })).resolves.toEqual([])
  })

  it('prescriptionService.listPrescriptions resolves', async () => {
    await expect(prescriptionService.listPrescriptions({}, ORG)).resolves.toEqual([])
  })

  it('analyticsService.getAnalyticsSummary resolves', async () => {
    await expect(analyticsService.getAnalyticsSummary(ORG)).resolves.toEqual({})
    expect(repoMock.getAnalytics).toHaveBeenCalledWith(ORG)
  })

  it('auditService.listAudit resolves and scopes the repository call', async () => {
    await expect(auditService.listAudit({}, ORG)).resolves.toEqual([])
    expect(repoMock.listAudit).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG })
    )
  })

  it('researchService.listExports resolves', async () => {
    await expect(researchService.listExports(ORG)).resolves.toEqual([])
    expect(repoMock.listResearchExports).toHaveBeenCalledWith(ORG)
  })
})
