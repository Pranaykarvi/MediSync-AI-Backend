import type { OrgRole } from '../types/org'

/**
 * Mirrors MediSync-AI-frontend/src/lib/permissions.ts — single source of truth for RBAC.
 * API routes map to the same AppRoute keys the frontend Sidebar uses.
 */
export type AppRoute =
  | '/app/dashboard'
  | '/app/cases'
  | '/app/cases/new'
  | '/app/cases/assign-doctor'
  | '/app/patients'
  | '/app/alerts'
  | '/app/prescriptions'
  | '/app/telemedicine'
  | '/app/voice'
  | '/app/operations'
  | '/app/community-health'
  | '/app/analytics'
  | '/app/audit-log'
  | '/app/research'
  | '/app/reception'
  | '/app/settings'
  | '/app/settings/organization'

export type AccessLevel = 'yes' | 'no' | 'limited' | 'view'

const MATRIX: Record<AppRoute, Record<OrgRole, AccessLevel>> = {
  '/app/dashboard': {
    hospital_admin: 'yes',
    doctor: 'yes',
    nurse: 'yes',
    front_desk: 'limited',
    community_health_worker: 'no',
  },
  '/app/cases': {
    hospital_admin: 'yes',
    doctor: 'yes',
    nurse: 'yes',
    front_desk: 'no',
    community_health_worker: 'no',
  },
  '/app/cases/new': {
    hospital_admin: 'yes',
    doctor: 'yes',
    nurse: 'yes',
    front_desk: 'no',
    community_health_worker: 'no',
  },
  '/app/cases/assign-doctor': {
    hospital_admin: 'yes',
    doctor: 'no',
    nurse: 'no',
    front_desk: 'yes',
    community_health_worker: 'no',
  },
  '/app/patients': {
    hospital_admin: 'yes',
    doctor: 'yes',
    nurse: 'yes',
    front_desk: 'limited',
    community_health_worker: 'no',
  },
  '/app/alerts': {
    hospital_admin: 'yes',
    doctor: 'yes',
    nurse: 'yes',
    front_desk: 'no',
    community_health_worker: 'no',
  },
  '/app/prescriptions': {
    hospital_admin: 'yes',
    doctor: 'yes',
    nurse: 'view',
    front_desk: 'no',
    community_health_worker: 'no',
  },
  '/app/telemedicine': {
    hospital_admin: 'yes',
    doctor: 'yes',
    nurse: 'no',
    front_desk: 'limited',
    community_health_worker: 'no',
  },
  '/app/voice': {
    // Every clinical role gets a dedicated voice agent (Doctor Line, Setu,
    // Aarogya, Scribe). Persona-level restrictions are enforced in the route.
    hospital_admin: 'yes',
    doctor: 'yes',
    nurse: 'yes',
    front_desk: 'yes',
    community_health_worker: 'yes',
  },
  '/app/operations': {
    hospital_admin: 'yes',
    doctor: 'view',
    nurse: 'yes',
    front_desk: 'yes',
    community_health_worker: 'no',
  },
  '/app/community-health': {
    hospital_admin: 'yes',
    doctor: 'no',
    nurse: 'no',
    front_desk: 'no',
    community_health_worker: 'yes',
  },
  '/app/analytics': {
    hospital_admin: 'yes',
    doctor: 'limited',
    nurse: 'view',
    front_desk: 'no',
    community_health_worker: 'no',
  },
  '/app/audit-log': {
    hospital_admin: 'yes',
    doctor: 'no',
    nurse: 'no',
    front_desk: 'no',
    community_health_worker: 'no',
  },
  '/app/research': {
    hospital_admin: 'yes',
    doctor: 'no',
    nurse: 'no',
    front_desk: 'no',
    community_health_worker: 'no',
  },
  '/app/reception': {
    hospital_admin: 'yes',
    doctor: 'limited',
    nurse: 'yes',
    front_desk: 'yes',
    community_health_worker: 'no',
  },
  '/app/settings': {
    hospital_admin: 'yes',
    doctor: 'yes',
    nurse: 'yes',
    front_desk: 'yes',
    community_health_worker: 'yes',
  },
  '/app/settings/organization': {
    hospital_admin: 'yes',
    doctor: 'no',
    nurse: 'no',
    front_desk: 'no',
    community_health_worker: 'no',
  },
}

export function canAccessRoute(role: OrgRole | string | undefined, path: string): boolean {
  if (!role) return false

  const normalized = path.split('?')[0] ?? path

  if (normalized.startsWith('/app/patients/')) {
    const level = MATRIX['/app/patients'][role as OrgRole]
    return level !== undefined && level !== 'no'
  }

  // Prefer longest match so `/app/cases/new` does not collapse to `/app/cases`
  const route = (Object.keys(MATRIX) as AppRoute[])
    .filter((r) => normalized === r || normalized.startsWith(`${r}/`))
    .sort((a, b) => b.length - a.length)[0]

  if (!route) return false

  const level = MATRIX[route][role as OrgRole]
  if (level === undefined) return false
  return level !== 'no'
}

/** Map /api/v1 request paths to frontend AppRoute keys for RBAC. */
export function apiPathToAppRoute(apiPath: string): AppRoute {
  const path = apiPath.replace(/^\/api\/v1/, '').split('?')[0] ?? apiPath

  if (path.startsWith('/org')) return '/app/settings/organization'
  if (path.startsWith('/users')) return '/app/settings'
  if (/^\/cases\/[^/]+\/assign-doctor/.test(path)) return '/app/cases/assign-doctor'
  if (path.startsWith('/cases')) return '/app/cases'
  if (path.startsWith('/patients')) return '/app/patients'
  if (path.startsWith('/alerts')) return '/app/alerts'
  if (path.startsWith('/prescriptions')) return '/app/prescriptions'
  if (path.startsWith('/telemedicine')) return '/app/telemedicine'
  if (path.startsWith('/operations')) return '/app/operations'
  if (path.startsWith('/community-health')) return '/app/community-health'
  if (path.startsWith('/reception')) return '/app/reception'
  if (path.startsWith('/analytics')) return '/app/analytics'
  if (path.startsWith('/audit')) return '/app/audit-log'
  if (path.startsWith('/research')) return '/app/research'
  if (path.startsWith('/voice')) return '/app/voice'

  return '/app/dashboard'
}
