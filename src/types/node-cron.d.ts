declare module 'node-cron' {
  interface ScheduledTask {
    start(): void
    stop(): void
  }

  interface CronSchedule {
    schedule(cronExpression: string, func: () => void): ScheduledTask
  }

  const cron: CronSchedule
  export default cron
}
