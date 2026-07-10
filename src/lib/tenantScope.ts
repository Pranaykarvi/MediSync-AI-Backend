import { AppError } from '../middleware/errorHandler'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Require a valid organization UUID from auth context — used before any tenant data access. */
export function requireOrganizationId(organizationId?: string): string {
  if (!organizationId || !UUID_RE.test(organizationId)) {
    throw new AppError(403, 'Organization context required')
  }
  return organizationId
}

type OrgScopedQuery<T> = {
  eq(column: string, value: string): T
}

/** Apply organization_id filter when organizationId is provided (same pattern as listPatients). */
export function scopeByOrganizationId<T extends OrgScopedQuery<T>>(
  query: T,
  organizationId?: string
): T {
  if (organizationId) {
    return query.eq('organization_id', organizationId)
  }
  return query
}

export function isValidUuid(id: string): boolean {
  return UUID_RE.test(id)
}
