import type { AgentId } from '../types/agent'
import type { AgentContext, AgentResult } from './types'

export interface BlackboardEntry {
  value: unknown
  writtenBy: AgentId | 'orchestrator'
  at: Date
}

export interface BlackboardContext {
  caseId: string
  runId: string
  read<T>(key: string): T | undefined
  write(key: string, value: unknown, writtenBy: AgentId | 'orchestrator'): void
  history(key: string): BlackboardEntry[]
  snapshot(): Record<string, BlackboardEntry[]>
}

export function createBlackboard(caseId: string, runId: string): BlackboardContext {
  const store = new Map<string, BlackboardEntry[]>()

  return {
    caseId,
    runId,
    read<T>(key: string): T | undefined {
      const entries = store.get(key)
      if (!entries || entries.length === 0) return undefined
      return entries[entries.length - 1]!.value as T
    },
    write(key: string, value: unknown, writtenBy: AgentId | 'orchestrator'): void {
      const entry: BlackboardEntry = { value, writtenBy, at: new Date() }
      const existing = store.get(key) ?? []
      existing.push(entry)
      store.set(key, existing)
    },
    history(key: string): BlackboardEntry[] {
      return [...(store.get(key) ?? [])]
    },
    snapshot(): Record<string, BlackboardEntry[]> {
      const out: Record<string, BlackboardEntry[]> = {}
      for (const [key, entries] of store.entries()) {
        out[key] = entries.map((e) => ({
          ...e,
          at: new Date(e.at),
        }))
      }
      return out
    },
  }
}

export function restoreBlackboard(
  caseId: string,
  runId: string,
  trace: Record<string, Array<Omit<BlackboardEntry, 'at'> & { at: string | Date }>>
): BlackboardContext {
  const board = createBlackboard(caseId, runId)
  for (const [key, entries] of Object.entries(trace)) {
    for (const entry of entries) {
      board.write(key, entry.value, entry.writtenBy)
    }
  }
  return board
}

export function serializeBlackboardTrace(
  board: BlackboardContext
): Record<string, Array<{ value: unknown; writtenBy: AgentId | 'orchestrator'; at: string }>> {
  const snap = board.snapshot()
  const out: Record<string, Array<{ value: unknown; writtenBy: AgentId | 'orchestrator'; at: string }>> = {}
  for (const [key, entries] of Object.entries(snap)) {
    out[key] = entries.map((e) => ({
      value: e.value,
      writtenBy: e.writtenBy,
      at: e.at.toISOString(),
    }))
  }
  return out
}

export function seedBlackboardContext(
  board: BlackboardContext,
  agentContext: AgentContext
): void {
  board.write('agent_context', agentContext, 'orchestrator')
}

export function getCompletedAgentIds(board: BlackboardContext): Set<AgentId> {
  const completed = new Set<AgentId>()
  const snapshot = board.snapshot()
  for (const key of Object.keys(snapshot)) {
    if (key.startsWith('agent:')) {
      const agentId = key.replace('agent:', '') as AgentId
      const result = board.read<AgentResult>(key)
      if (result) completed.add(agentId)
    }
  }
  return completed
}
