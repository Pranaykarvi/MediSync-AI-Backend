export type AgentId =
  | 'nlp'
  | 'hypothesis'
  | 'lab'
  | 'drug'
  | 'temporal'
  | 'evidence'
  | 'imaging'
  | 'epidemiological'

export type AgentStatus = 'idle' | 'queued' | 'running' | 'complete' | 'error'

export interface AgentMeta {
  id: AgentId
  name: string
  shortName: string
  description: string
  color: string
  hexColor: string
}

export const AGENT_META: Record<AgentId, AgentMeta> = {
  nlp: {
    id: 'nlp',
    name: 'Clinical NLP Agent',
    shortName: 'NLP',
    description: 'Extracts symptoms, history, and clinical entities from notes',
    color: 'var(--agent-nlp)',
    hexColor: '#8B5CF6',
  },
  hypothesis: {
    id: 'hypothesis',
    name: 'Hypothesis Agent',
    shortName: 'HYP',
    description: 'Generates ranked differential diagnosis candidates',
    color: 'var(--agent-hypothesis)',
    hexColor: '#3B82F6',
  },
  lab: {
    id: 'lab',
    name: 'Lab Correlation Agent',
    shortName: 'LAB',
    description: 'Correlates lab results and vitals with each hypothesis',
    color: 'var(--agent-lab)',
    hexColor: '#06B6D4',
  },
  drug: {
    id: 'drug',
    name: 'Drug Safety Agent',
    shortName: 'DRG',
    description: 'Checks interactions, contraindications, and NLEM availability',
    color: 'var(--agent-drug)',
    hexColor: '#F59E0B',
  },
  temporal: {
    id: 'temporal',
    name: 'Temporal History Agent',
    shortName: 'TMP',
    description: 'Analyzes longitudinal patient history and disease progression',
    color: 'var(--agent-temporal)',
    hexColor: '#10B981',
  },
  evidence: {
    id: 'evidence',
    name: 'Evidence Retrieval Agent',
    shortName: 'EVI',
    description: 'Retrieves supporting clinical literature from PubMed and guidelines',
    color: 'var(--agent-evidence)',
    hexColor: '#EC4899',
  },
  imaging: {
    id: 'imaging',
    name: 'Imaging Analysis Agent',
    shortName: 'IMG',
    description: 'Pre-analyzes uploaded imaging and photographs',
    color: 'var(--agent-imaging)',
    hexColor: '#F97316',
  },
  epidemiological: {
    id: 'epidemiological',
    name: 'Epidemiological Agent',
    shortName: 'EPI',
    description: 'Adjusts priors based on regional outbreak data and disease surveillance',
    color: 'var(--agent-epi)',
    hexColor: '#6366F1',
  },
}

export const AGENT_IDS: AgentId[] = [
  'nlp',
  'hypothesis',
  'lab',
  'drug',
  'temporal',
  'evidence',
  'imaging',
  'epidemiological',
]

export interface AgentOutput {
  agentId: AgentId
  status: AgentStatus
  confidence: number
  summary: string
  rawOutput: Record<string, unknown>
  sourcesUsed: string[]
  startedAt?: string
  completedAt?: string
  durationMs?: number
  errorMessage?: string
  modelVersion?: string
  guidelineVersionRef?: string
}
