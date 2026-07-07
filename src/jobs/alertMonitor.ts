import { repository } from '../db/repository'
import { logger } from '../lib/logger'
import type { Alert } from '../types/alert'

const ESCALATION_THRESHOLD_MS = 15 * 60 * 1000

function isAlert(value: unknown): value is Alert {
  return typeof value === 'object' && value !== null && 'severity' in value
}

/**
 * Escalates critical alerts that have been active for more than 15 minutes without review.
 * Called by the cron job in jobs/index.ts.
 */
export async function runAlertMonitor(): Promise<void> {
  try {
    const activeAlerts = (await repository.listAlerts({ severity: 'critical', status: 'active' })).filter(isAlert)

    if (activeAlerts.length === 0) {
      logger.debug('alertMonitor: no active critical alerts')
      return
    }

    const now = Date.now()
    const stale = activeAlerts.filter((alert) => {
      const age = now - new Date(alert.triggeredAt).getTime()
      return age >= ESCALATION_THRESHOLD_MS
    })

    if (stale.length === 0) {
      logger.debug('alertMonitor: no stale critical alerts to escalate')
      return
    }

    await Promise.allSettled(
      stale.map((alert) =>
        repository.updateAlert(alert.id, {
          status: 'escalated',
          reviewedAt: new Date().toISOString(),
          reviewedBy: 'system',
        })
      )
    )

    logger.warn('alertMonitor: escalated stale critical alerts', { count: stale.length })
  } catch (error) {
    logger.error('alertMonitor: failed', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
