export const ORG_ROLES = [
  'hospital_admin',
  'doctor',
  'nurse',
  'front_desk',
  'community_health_worker',
] as const

export type OrgRole = (typeof ORG_ROLES)[number]

export type OrgMemberStatus = 'invited' | 'active' | 'disabled'

export type DemoRequestStatus = 'pending' | 'in_progress' | 'approved' | 'rejected'

export type PlatformActionType =
  | 'demo_request_approved'
  | 'demo_request_rejected'
  | 'organization_provisioned'
  | 'member_invited'
  | 'member_role_changed'
  | 'member_disabled'
  | 'member_activated'
  | 'invite_resent'

export interface DemoRequest {
  id: string
  hospitalName: string
  contactName: string
  contactEmail: string
  contactPhone?: string
  tierInterest?: 'rural' | 'semi-urban' | 'urban'
  message?: string
  status: DemoRequestStatus
  reviewedBy?: string
  reviewedAt?: string
  createdAt: string
}

export interface OrganizationRecord {
  id: string
  name: string
  type: string
  tier: string
  district?: string
  state?: string
  pincode?: string
  subscriptionPlan: string
  isActive: boolean
  createdAt: string
}

export interface OrganizationMember {
  id: string
  organizationId: string
  clerkUserId: string
  email: string
  name?: string
  specialization?: string
  role: OrgRole
  status: OrgMemberStatus
  mustResetPassword: boolean
  invitedBy?: string
  invitedAt: string
  activatedAt?: string
  createdAt: string
  updatedAt: string
}

export interface PlatformAuditEntry {
  id: string
  actorClerkId: string
  actionType: PlatformActionType
  targetOrganizationId?: string
  description?: string
  metadata?: Record<string, unknown>
  createdAt: string
}
