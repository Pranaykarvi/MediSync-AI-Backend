import { requireOrganizationId } from './requireOrganizationId'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Re-exported hard assertion — see src/lib/requireOrganizationId.ts.
 * Kept here so existing `import { requireOrganizationId } from '../lib/tenantScope'`
 * call sites all share the single enforcement path.
 */
export { requireOrganizationId }

type OrgScopedQuery<T> = {
  eq(column: string, value: string): T
}

/**
 * Apply a MANDATORY organization_id filter. The old optional variant
 * (scopeByOrganizationId — skip the filter when organizationId is missing)
 * silently read across tenants and is intentionally gone — absence now throws.
 */
export function scopeToOrganization<T extends OrgScopedQuery<T>>(
  query: T,
  organizationId: string | undefined | null
): T {
  return query.eq('organization_id', requireOrganizationId(organizationId))
}

export function isValidUuid(id: string): boolean {
  return UUID_RE.test(id)
}
