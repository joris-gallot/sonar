import pino from 'pino'
import { env } from './env.ts'

export const logger = pino({
  level: env.LOG_LEVEL,
  // JSON on stdout in production so the log collector can parse it; pretty output only for local dev.
  transport: env.NODE_ENV === 'development' ? { target: 'pino-pretty' } : undefined,
})
