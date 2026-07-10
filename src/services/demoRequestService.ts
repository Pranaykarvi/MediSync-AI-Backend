import { repository } from '../db/repository'
import type { DemoRequest } from '../types/org'

export async function createDemoRequest(data: {
  hospitalName: string
  contactName: string
  contactEmail: string
  contactPhone?: string
  tierInterest?: 'rural' | 'semi-urban' | 'urban'
  message?: string
}): Promise<DemoRequest> {
  const row = await repository.createDemoRequest(data)
  return row as DemoRequest
}

export async function listDemoRequests(status?: string): Promise<DemoRequest[]> {
  const rows = await repository.listDemoRequests(status ? { status } : undefined)
  return rows as DemoRequest[]
}

export async function getDemoRequest(id: string): Promise<DemoRequest | null> {
  const row = await repository.getDemoRequestById(id)
  return (row as DemoRequest) ?? null
}
