import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = process.env.SUPABASE_URL!
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)

async function main() {
  // Step 1: Find all patients with organization_id IS NULL
  const { data: orphans, error: orphanErr } = await db
    .from('patients')
    .select('id, name, registered_by, created_at')
    .is('organization_id', null)

  if (orphanErr) { console.error('Query error:', orphanErr); process.exit(1) }

  console.log(`\n=== Orphaned patients (organization_id IS NULL): ${orphans?.length ?? 0} ===`)
  if (!orphans || orphans.length === 0) {
    console.log('None found — no repair needed.')
    return
  }

  for (const p of orphans) {
    console.log(`  ID: ${p.id} | Name: ${p.name} | registered_by: ${p.registered_by ?? 'NULL'} | created: ${p.created_at?.slice(0,10)}`)
  }

  // Step 2: For each, look up registered_by in organization_members
  console.log('\n=== Inferring org from registered_by ===')

  const canInfer: Array<{ patientId: string; name: string; orgId: string }> = []
  const cannotInfer: Array<{ patientId: string; name: string; reason: string }> = []

  for (const p of orphans) {
    if (!p.registered_by) {
      cannotInfer.push({ patientId: p.id, name: p.name, reason: 'registered_by is NULL' })
      continue
    }

    const { data: member } = await db
      .from('organization_members')
      .select('organization_id, email, role')
      .eq('clerk_user_id', p.registered_by)
      .maybeSingle()

    if (member && member.organization_id) {
      canInfer.push({ patientId: p.id, name: p.name, orgId: member.organization_id })
      console.log(`  [CAN INFER] ${p.id} "${p.name}" → org ${member.organization_id} (from member ${member.email})`)
    } else {
      // Try dev synthetic user — check if registered_by starts with "dev-" pattern
      cannotInfer.push({
        patientId: p.id,
        name: p.name,
        reason: `registered_by "${p.registered_by}" not found in organization_members`
      })
      console.log(`  [CANNOT INFER] ${p.id} "${p.name}" — ${p.registered_by} has no org_member row`)
    }
  }

  // Step 3: Apply backfills for inferred orgs
  if (canInfer.length > 0) {
    console.log(`\n=== Backfilling ${canInfer.length} patients ===`)
    for (const item of canInfer) {
      const { error } = await db
        .from('patients')
        .update({ organization_id: item.orgId })
        .eq('id', item.patientId)
        .is('organization_id', null)

      if (error) {
        console.log(`  [FAILED] ${item.patientId} "${item.name}": ${error.message}`)
      } else {
        console.log(`  [FIXED] ${item.patientId} "${item.name}" → org ${item.orgId}`)
      }
    }
  }

  // Step 4: Report cannot-infer separately
  if (cannotInfer.length > 0) {
    console.log(`\n=== ${cannotInfer.length} patients whose org CANNOT be inferred ===`)
    for (const item of cannotInfer) {
      console.log(`  ${item.patientId} "${item.name}" — reason: ${item.reason}`)
    }
    console.log('\nThese are likely dev-bypass or seed records. Flagging for user decision before any action.')
  }

  // Step 5: Post-repair verification
  const { data: stillOrphaned } = await db
    .from('patients')
    .select('id')
    .is('organization_id', null)

  console.log(`\n=== Post-repair: patients still orphaned: ${stillOrphaned?.length ?? 0} ===`)
}

main().catch(console.error)
