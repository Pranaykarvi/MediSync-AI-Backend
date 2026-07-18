import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockListDocumentEmbeddings = vi.fn()
const mockListPatientConversationMemory = vi.fn()
const mockGetPatientById = vi.fn()

vi.mock('../db/repository', () => ({
  repository: {
    listDocumentEmbeddings: (...args: unknown[]) => mockListDocumentEmbeddings(...args),
    listPatientConversationMemory: (...args: unknown[]) => mockListPatientConversationMemory(...args),
    getPatientById: (...args: unknown[]) => mockGetPatientById(...args),
  },
}))

vi.mock('../config/pinecone', () => ({
  isPineconeConfigured: false,
  getPineconeIndex: () => null,
}))

vi.mock('../services/embeddingService', () => ({
  embedTexts: vi.fn(async (texts: string[]) => texts.map(() => [0.1, 0.2])),
  embedText: vi.fn(async () => [0.1, 0.2]),
  getEmbeddingModelName: () => 'text-embedding-3-small',
}))

import { searchPatientVault, assertPatientInOrganization } from '../services/vaultService'
import { assertToolAccess } from '../voice/tools'

describe('vault org+patient scoping', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetPatientById.mockResolvedValue({
      id: 'patient-a',
      organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    })
    mockListDocumentEmbeddings.mockResolvedValue([
      {
        id: 'emb-1',
        uploadedDocumentId: 'DOC-1',
        chunkText: 'Patient A lab results show elevated glucose',
        pineconeVectorId: 'doc-DOC-1-0',
        createdAt: '2026-01-01T00:00:00Z',
      },
    ])
    mockListPatientConversationMemory.mockResolvedValue([])
  })

  it('returns nothing when caller organization does not match vault organization', async () => {
    const results = await searchPatientVault({
      organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      patientId: 'patient-a',
      query: 'glucose',
      callerOrganizationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    })
    expect(results).toEqual([])
    expect(mockGetPatientById).not.toHaveBeenCalled()
  })

  it('rejects patients outside the caller organization', async () => {
    mockGetPatientById.mockResolvedValue({
      id: 'patient-b',
      organizationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    })

    await expect(
      assertPatientInOrganization('patient-b', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    ).rejects.toThrow(/does not belong/)
  })

  it('does not return Patient A vault data when queried as Patient B', async () => {
    mockGetPatientById.mockResolvedValue({
      id: 'patient-b',
      organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    })
    mockListDocumentEmbeddings.mockImplementation(async (filters?: { patientId?: string }) => {
      if (filters?.patientId !== 'patient-a') return []
      return [
        {
          id: 'emb-1',
          uploadedDocumentId: 'DOC-1',
          chunkText: 'Patient A confidential record',
          pineconeVectorId: 'doc-DOC-1-0',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ]
    })

    const results = await searchPatientVault({
      organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      patientId: 'patient-b',
      query: 'confidential',
      callerOrganizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    })

    expect(results).toEqual([])
  })

  it('scopes searchPatientVault tool to intake and dictation personas only', () => {
    expect(() => assertToolAccess('patient_intake', 'searchPatientVault')).not.toThrow()
    expect(() => assertToolAccess('doctor_dictation', 'searchPatientVault')).not.toThrow()
    expect(() => assertToolAccess('appointment_taker', 'searchPatientVault')).toThrow()
  })
})
