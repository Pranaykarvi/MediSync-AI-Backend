import type { AgentOutput } from './agent'
import type { PipelineStatus } from './case'

export interface ApiErrorBody {
  error: string
  message?: string
  code?: string
  issues?: Array<{ field: string; message: string }>
}

export interface PipelineTriggerResponse {
  jobId: string
}

export interface PipelineStatusResponse {
  status: PipelineStatus
  startedAt?: string
  completedAt?: string
  agents?: AgentOutput[]
  completedAgents?: number
  totalAgents?: number
  interAgentAgreement?: number | null
}

export interface PaginatedQuery {
  limit?: number
  offset?: number
}

export interface AuditQuery extends PaginatedQuery {
  actor?: string
  action?: string
  from?: string
  to?: string
  actorId?: string
  actionType?: string
  entityId?: string
  entityType?: string
}

export interface UserInviteBody {
  email: string
  role: string
}

export interface UserRoleUpdateBody {
  role: string
}

export interface AlertStatusUpdateBody {
  status: 'reviewed' | 'escalated' | 'dismissed' | 'active'
}
