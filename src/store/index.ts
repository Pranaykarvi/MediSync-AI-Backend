import fs from 'node:fs'
import path from 'node:path'

const SEED_DIR = path.join(process.cwd(), 'seed')

function loadJson<T>(filename: string): T {
  const filePath = path.join(SEED_DIR, filename)
  return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T
}

export interface StoreState {
  cases: unknown[]
  caseListItems: unknown[]
  patients: unknown[]
  alerts: unknown[]
  analytics: {
    accuracy: unknown[]
    calibration: unknown[]
    agentDisagreement: unknown[]
    caseVolume: unknown[]
    conditions: unknown[]
    summary: unknown
  }
  prescriptions: unknown[]
  telemedicine: unknown[]
  users: unknown[]
  operations: {
    beds: unknown[]
    otSchedule: unknown[]
    pharmacy: unknown[]
  }
  audit: unknown[]
  researchExports: unknown[]
  communityHealth: {
    patients: unknown[]
    homeVisits: unknown[]
    referrals: unknown[]
  }
  pipelineJobs: Record<string, { status: string; startedAt: string }>
}

function defaultCommunityHealth() {
  return {
    patients: [
      { id: 'CH-001', name: 'Sunita Devi', abhaId: '91-4521-8834-2101', village: 'Rampur', lastVisit: new Date().toISOString(), riskLevel: 'medium' },
      { id: 'CH-002', name: 'Ram Kumar', abhaId: '91-4521-8834-2102', village: 'Bijapur', lastVisit: new Date(Date.now() - 86400000).toISOString(), riskLevel: 'low' },
      { id: 'CH-003', name: 'Lakshmi Bai', abhaId: '91-4521-8834-2103', village: 'Rampur', lastVisit: new Date(Date.now() - 172800000).toISOString(), riskLevel: 'high' },
    ],
    homeVisits: [
      { id: 'HV-001', patientId: 'CH-001', patientName: 'Sunita Devi', scheduledAt: new Date().toISOString(), status: 'scheduled', purpose: 'Antenatal checkup' },
      { id: 'HV-002', patientId: 'CH-003', patientName: 'Lakshmi Bai', scheduledAt: new Date(Date.now() + 86400000).toISOString(), status: 'scheduled', purpose: 'TB follow-up' },
    ],
    referrals: [
      { id: 'REF-001', patientId: 'CH-003', patientName: 'Lakshmi Bai', facility: 'District Hospital', reason: 'Persistent fever', status: 'pending', createdAt: new Date().toISOString() },
    ],
  }
}

export function createStore(): StoreState {
  return {
    cases: loadJson('cases.json'),
    caseListItems: loadJson('caseListItems.json'),
    patients: loadJson('patients.json'),
    alerts: loadJson('alerts.json'),
    analytics: loadJson('analytics.json'),
    prescriptions: loadJson('prescriptions.json'),
    telemedicine: loadJson('telemedicine.json'),
    users: loadJson('users.json'),
    operations: loadJson('operations.json'),
    audit: loadJson('audit.json'),
    researchExports: [],
    communityHealth: defaultCommunityHealth(),
    pipelineJobs: {},
  }
}

export const store = createStore()

export function appendAudit(entry: Record<string, unknown>) {
  const auditEntry = {
    id: `AUD-${Date.now()}`,
    timestamp: new Date().toISOString(),
    ...entry,
  }
  ;(store.audit as unknown[]).unshift(auditEntry)
  return auditEntry
}
