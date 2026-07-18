import { AppError } from '../middleware/errorHandler'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Hard tenant-isolation assertion. Every function that reads or writes
 * org-scoped data (patients, cases, alerts, prescriptions, analytics, vault
 * documents, agent outputs, diagnosis candidates, audit log, research exports)
 * must call this as its first step. Absent / placeholder / non-UUID values are
 * a violation, never a "list everything" wildcard.
 */
export function requireOrganizationId(orgId: string | undefined | null): string {
  if (!orgId || orgId === 'org-default' || orgId.trim() === '' || !UUID_RE.test(orgId)) {
    throw new AppError(
      403,
      'TENANT_ISOLATION_VIOLATION: organizationId is required and must be a real UUID'
    )
  }
  return orgId
}
