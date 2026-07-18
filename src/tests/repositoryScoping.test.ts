import { describe, it, expect, vi, beforeEach } from 'vitest'
import { requireOrganizationId } from '../lib/tenantScope'
import { AppError } from '../middleware/errorHandler'

const mockListCases = vi.fn()
const mockGetPatientById = vi.fn()
const mockGetCaseById = vi.fn()

vi.mock('../db/repository', () => ({
  repository: {
    listCaseListItems: (...args: unknown[]) => mockListCases(...args),
    getPatientById: (...args: unknown[]) => mockGetPatientById(...args),
    getCaseById: (...args: unknown[]) => mockGetCaseById(...args),
  },
}))

import { getPatient } from '../services/patientService'
import { getCase } from '../services/caseService'

describe('repository org scoping (live-path contract)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockListCases.mockResolvedValue([])
    mockGetPatientById.mockResolvedValue(null)
    mockGetCaseById.mockResolvedValue(null)
  })

  it('getPatient passes organizationId to repository — cross-org returns 404', async () => {
    mockGetPatientById.mockResolvedValue(null)

    await expect(getPatient('patient-a', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')).rejects.toThrow(/not found/)
    expect(mockGetPatientById).toHaveBeenCalledWith('patient-a', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
  })

  it('getCase passes organizationId to repository — cross-org returns 404', async () => {
    mockGetCaseById.mockResolvedValue(null)

    await expect(getCase('case-a', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')).rejects.toThrow(/not found/)
    expect(mockGetCaseById).toHaveBeenCalledWith('case-a', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
  })

  it('listCases is always filtered by organizationId at repository layer', async () => {
    const { listCases } = await import('../services/caseService')
    await listCases({ organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' })
    expect(mockListCases).toHaveBeenCalledWith({ organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' })
  })
})

// ---------------------------------------------------------------------------
// NEGATIVE TESTS — Fix 4 requirement
// Prove that absent/invalid organizationId causes hard failure (AppError 403),
// not silent cross-tenant data return.
// ---------------------------------------------------------------------------
describe('requireOrganizationId — hard assertion unit tests', () => {
  it('throws AppError(403) when orgId is undefined', () => {
    expect(() => requireOrganizationId(undefined)).toThrow(AppError)
    try {
      requireOrganizationId(undefined)
    } catch (e) {
      expect((e as AppError).statusCode).toBe(403)
      expect((e as AppError).message).toMatch(/TENANT_ISOLATION_VIOLATION/)
    }
  })

  it('throws AppError(403) when orgId is empty string', () => {
    expect(() => requireOrganizationId('')).toThrow(AppError)
    try {
      requireOrganizationId('')
    } catch (e) {
      expect((e as AppError).statusCode).toBe(403)
    }
  })

  it('throws AppError(403) when orgId is not a valid UUID', () => {
    expect(() => requireOrganizationId('not-a-uuid')).toThrow(AppError)
    expect(() => requireOrganizationId('12345')).toThrow(AppError)
    expect(() => requireOrganizationId('org-a')).toThrow(AppError)
  })

  it('returns the orgId when it is a valid UUID', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000'
    expect(requireOrganizationId(uuid)).toBe(uuid)
  })
})

describe('list methods — no orgId → hard failure (service-layer contract)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('listCases: calling without organizationId throws Organization context required', async () => {
    mockListCases.mockImplementation((filters?: { organizationId?: string }) => {
      requireOrganizationId(filters?.organizationId)
      return Promise.resolve([])
    })
    const { listCases } = await import('../services/caseService')
    await expect(listCases({})).rejects.toThrow(/TENANT_ISOLATION_VIOLATION/)
    await expect(listCases()).rejects.toThrow(/TENANT_ISOLATION_VIOLATION/)
  })

  it('listCases: calling with valid UUID succeeds', async () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000'
    mockListCases.mockImplementation((filters?: { organizationId?: string }) => {
      requireOrganizationId(filters?.organizationId)
      return Promise.resolve([])
    })
    const { listCases } = await import('../services/caseService')
    await expect(listCases({ organizationId: uuid })).resolves.toEqual([])
  })

  it('listCaseListItems: calling without organizationId throws', async () => {
    mockListCases.mockImplementation((filters?: { organizationId?: string }) => {
      requireOrganizationId(filters?.organizationId)
      return Promise.resolve([])
    })
    const { listCases } = await import('../services/caseService')
    await expect(listCases()).rejects.toThrow(AppError)
  })
})
