import cron from 'node-cron'
import { promises as fs } from 'fs'
import path from 'path'
import { logger } from '../lib/logger'
import { repository } from '../db/repository'
import { runAlertMonitor } from './alertMonitor'
import { getSupabase } from '../config/supabase'
import { REGIONAL_PREVALENCE, fetchOutbreakData, setCachedOutbreaks } from '../lib/idsp'
import * as emailService from '../services/emailService'

function pipelineTimeoutGuard(): void {
  void repository
    .failStaleRunningPipelines(10 * 60 * 1000)
    .then((count) => {
      if (count > 0) {
        logger.warn('Pipeline timeout guard triggered', { count })
      }
    })
    .catch((error: unknown) => {
      logger.error('Pipeline timeout guard failed', { error: String(error) })
    })
}

function criticalAlertEscalationCheck(): void {
  void runAlertMonitor()
}

/**
 * F.3 — email assigned doctors about follow-ups due tomorrow, once each.
 * Requires migration 016 (follow_up_date / follow_up_notified columns).
 */
async function sendFollowUpReminders(): Promise<void> {
  logger.info('CRON: running follow-up reminder job')
  const db = getSupabase()
  if (!db) {
    logger.warn('CRON: follow-up reminders skipped — Supabase not configured')
    return
  }

  const now = new Date()
  const start = new Date(now)
  start.setDate(start.getDate() + 1)
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setHours(23, 59, 59, 999)

  const { data: prescriptions, error } = await db
    .from('prescriptions')
    .select(
      'id, patient_name, patient_id, doctor_id, doctor_name, diagnosis_name, diagnosis_icd, follow_up_date, organization_id, case_id'
    )
    .gte('follow_up_date', start.toISOString())
    .lte('follow_up_date', end.toISOString())
    .eq('follow_up_notified', false)
    .eq('status', 'active')

  if (error) {
    logger.error('CRON: failed to fetch follow-up prescriptions', { error: error.message })
    return
  }
  if (!prescriptions || prescriptions.length === 0) {
    logger.info('CRON: no follow-up reminders to send')
    return
  }

  let sent = 0
  for (const p of prescriptions as Array<Record<string, unknown>>) {
    try {
      const { data: member } = await db
        .from('organization_members')
        .select('email, name')
        .eq('organization_id', p.organization_id as string)
        .eq('clerk_user_id', p.doctor_id as string)
        .maybeSingle()

      const email = (member as { email?: string } | null)?.email
      if (!email) continue

      await emailService.sendFollowUpReminder({
        to: email,
        doctorName: (member as { name?: string }).name || String(p.doctor_name ?? ''),
        patientName: String(p.patient_name ?? 'Patient'),
        caseId: (p.case_id as string) ?? null,
        diagnosis: (p.diagnosis_name as string) ?? null,
        icdCode: (p.diagnosis_icd as string) ?? null,
        followUpDate: String(p.follow_up_date),
      })

      await db.from('prescriptions').update({ follow_up_notified: true }).eq('id', p.id as string)
      sent++
    } catch (err) {
      logger.error('CRON: follow-up reminder failed for prescription', {
        id: String(p.id),
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  logger.info(`CRON: follow-up reminders sent: ${sent}/${prescriptions.length}`)
}

/** F.4 — refresh IDSP outbreak data into the in-memory cache. */
async function refreshIDSPData(): Promise<void> {
  logger.info('CRON: refreshing IDSP outbreak data')
  const states = Object.keys(REGIONAL_PREVALENCE)
  let refreshed = 0
  for (const state of states) {
    try {
      const outbreaks = await fetchOutbreakData(state)
      if (outbreaks && outbreaks.length > 0) {
        setCachedOutbreaks(state, outbreaks)
        refreshed++
      }
    } catch (err) {
      logger.warn(`CRON: IDSP refresh failed for ${state}`, {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  if (refreshed === 0) {
    logger.warn('CRON: IDSP API unavailable — using cached data')
  } else {
    logger.info(`CRON: IDSP data refreshed for ${refreshed}/${states.length} states`)
  }
}

/** F.5 — snapshot weekly analytics per organization to a JSON log file. */
async function computeWeeklyAnalytics(): Promise<void> {
  logger.info('CRON: computing weekly analytics')
  const db = getSupabase()
  if (!db) {
    logger.warn('CRON: weekly analytics skipped — Supabase not configured')
    return
  }

  const { data: orgs, error } = await db
    .from('organizations')
    .select('id, name')
    .eq('is_active', true)

  if (error || !orgs) {
    logger.error('CRON: failed to fetch organizations', { error: error?.message })
    return
  }

  const week = new Date().toISOString().split('T')[0] ?? 'unknown'
  const snapshot: Record<string, unknown> = {
    computed_at: new Date().toISOString(),
    week_of: week,
    organizations: {} as Record<string, unknown>,
  }
  const orgsOut = snapshot.organizations as Record<string, unknown>

  for (const org of orgs as Array<{ id: string; name: string }>) {
    try {
      const [{ data: summary }, { data: accuracy }, { data: conditions }] = await Promise.all([
        db.rpc('analytics_summary', { p_organization_id: org.id }),
        db.rpc('diagnostic_accuracy_daily', { days: 7, p_organization_id: org.id }),
        db.rpc('top_conditions', { max_rows: 10, p_organization_id: org.id }),
      ])
      orgsOut[org.id] = { name: org.name, summary, accuracy, topConditions: conditions }
    } catch (err) {
      logger.warn(`CRON: analytics failed for org ${org.id}`, {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const logsDir = path.join(process.cwd(), 'logs')
  await fs.mkdir(logsDir, { recursive: true })
  await fs.writeFile(
    path.join(logsDir, `analytics-${week}.json`),
    JSON.stringify(snapshot, null, 2)
  )
  logger.info(`CRON: weekly analytics computed for ${orgs.length} organizations`)
}

/** Wrap an async job so a rejection is logged, never left unhandled. */
function runJob(name: string, job: () => Promise<void>): void {
  void job().catch((error: unknown) => {
    logger.error(`CRON: ${name} failed`, {
      error: error instanceof Error ? error.message : String(error),
    })
  })
}

export function startScheduler(): void {
  cron.schedule('*/5 * * * *', pipelineTimeoutGuard)
  cron.schedule('*/5 * * * *', criticalAlertEscalationCheck)
  // 02:30 UTC = 08:00 IST daily
  cron.schedule('30 2 * * *', () => runJob('sendFollowUpReminders', sendFollowUpReminders))
  cron.schedule('0 */6 * * *', () => runJob('refreshIDSPData', refreshIDSPData))
  // Monday 00:00 UTC
  cron.schedule('0 0 * * 1', () => runJob('computeWeeklyAnalytics', computeWeeklyAnalytics))
  logger.info('Background job scheduler started')
}
