import process from 'node:process'
import { serve } from '@hono/node-server'
import { startAlerts } from './alerts/index.ts'
import { scheduleTrafficRetention } from './analytics/retention.ts'
import { app } from './app.ts'
import { prepareSetup } from './auth/setup.ts'
import { scheduleErrorRetention } from './errors/retention.ts'
import { env } from './lib/env.ts'
import { logger } from './lib/logger.ts'
import { logStore } from './logs/index.ts'
import { logBus } from './logs/live.ts'
import { runLogMaintenance, scheduleLogMaintenance } from './logs/maintenance.ts'
import { scheduleMetrics } from './metrics/scheduler.ts'
import { scheduleUptime } from './uptime/scheduler.ts'

const SHUTDOWN_GRACE_MS = 5_000

function start(): void {
  const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
    logger.info(`sonar server running on port ${info.port}`)
    void prepareSetup().then((code) => {
      if (code)
        logger.warn({ setupCode: code }, `No account yet: sign up at ${env.BASE_URL} with setup code ${code}`)
    })
  })

  let stopping = false
  const shutdown = (signal: string): void => {
    if (stopping)
      return
    stopping = true
    logger.info({ signal }, 'shutting down')
    // Live tails never end on their own and would hold server.close() until Docker kills the container.
    logBus.close()
    server.close(() => process.exit(0))
    // In-flight requests get a few seconds, well within Docker's 10 s stop timeout.
    setTimeout(() => {
      if ('closeAllConnections' in server)
        server.closeAllConnections()
    }, SHUTDOWN_GRACE_MS).unref()
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

// Partitions must exist before the first ingest.
runLogMaintenance(logStore, new Date(), env.LOG_RETENTION_DAYS)
  .then((dropped) => {
    if (dropped.length > 0)
      logger.info({ dropped }, 'dropped expired log partitions')
    scheduleLogMaintenance(logStore, env.LOG_RETENTION_DAYS)
    scheduleErrorRetention(env.ERROR_RETENTION_DAYS)
    scheduleTrafficRetention(env.TRAFFIC_RETENTION_DAYS)
    scheduleUptime(env.UPTIME_RETENTION_DAYS)
    scheduleMetrics(env.METRICS_RETENTION_DAYS)
    return startAlerts()
  })
  .then(() => {
    start()
  })
  .catch((err) => {
    logger.fatal({ err }, 'startup failed')
    process.exit(1)
  })
