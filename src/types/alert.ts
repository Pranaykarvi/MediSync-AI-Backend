import type { AgentId } from './agent'

export type AlertType =
  | 'sepsis'
  | 'cardiac'
  | 'stroke'
  | 'critical_vitals'
  | 'drug_interaction'
  | 'high_risk'
  | 'pipeline_complete'
  | 'specialist_response'
  | 'outbreak_nearby'

export type AlertSeverity = 'critical' | 'warning' | 'info'
export type AlertStatus = 'active' | 'reviewed' | 'escalated' | 'dismissed'

export interface Alert {
  id: string
  caseId: string
  patientId: string
  patientName: string
  type: AlertType
  severity: AlertSeverity
  message: string
  detail: string
  triggeredBy: AgentId | 'system' | 'ml_model' | 'rule_engine'
  triggeredAt: string
  status: AlertStatus
  reviewedBy?: string
  reviewedAt?: string
}
