import process from 'node:process'
import { serve } from '@hono/node-server'
import { app } from './app.ts'
import { env } from './lib/env.ts'
import { logger } from './lib/logger.ts'
import { logStore } from './logs/index.ts'

const DAY_MS = 24 * 60 * 60 * 1000

function start(): void {
  const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
    logger.info(`sonar server running on port ${info.port}`)
  })

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'shutting down')
    server.close(() => process.exit(0))
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

// Yesterday covers late-arriving logs right after midnight UTC; the week ahead keeps ingest
// working until the daily maintenance job (SON-6) takes over.
const now = Date.now()
logStore.ensurePartitions(new Date(now - DAY_MS), new Date(now + 7 * DAY_MS))
  .then(start)
  .catch((err) => {
    logger.fatal({ err }, 'failed to prepare log partitions')
    process.exit(1)
  })
