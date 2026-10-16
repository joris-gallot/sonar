import process from 'node:process'
import { serve } from '@hono/node-server'
import { app } from './app'
import { env } from './lib/env'
import { logger } from './lib/logger'

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  logger.info(`sonar server running on port ${info.port}`)
})

function shutdown(signal: string): void {
  logger.info({ signal }, 'shutting down')
  server.close(() => process.exit(0))
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
