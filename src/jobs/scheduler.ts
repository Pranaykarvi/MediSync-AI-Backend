import cron from 'node-cron'
import { logger } from '../lib/logger'
import { repository } from '../db/repository'
import { runAlertMonitor } from './alertMonitor'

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

function sendFollowUpReminders(): void {
  logger.info('Follow-up reminder job stub executed')
}

function refreshIDSPData(): void {
  logger.info('IDSP refresh job stub executed')
}

function computeWeeklyAnalytics(): void {
  logger.info('Weekly analytics cache job stub executed')
}

export function startScheduler(): void {
  cron.schedule('*/5 * * * *', pipelineTimeoutGuard)
  cron.schedule('*/5 * * * *', criticalAlertEscalationCheck)
  cron.schedule('0 6 * * *', sendFollowUpReminders)
  cron.schedule('0 */6 * * *', refreshIDSPData)
  cron.schedule('0 0 * * 0', computeWeeklyAnalytics)
  logger.info('Background job scheduler started')
}
