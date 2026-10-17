import { drizzle } from 'drizzle-orm/node-postgres'
import { env } from '../lib/env.ts'
import { logger } from '../lib/logger.ts'
import * as schema from './schemas/index.ts'

export const db = drizzle({
  schema,
  connection: {
    user: env.POSTGRES_USER,
    host: env.POSTGRES_HOST,
    database: env.POSTGRES_DB,
    password: env.POSTGRES_PASSWORD,
    port: env.POSTGRES_PORT,
    max: 10,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 30_000,
  },
})

export type Db = typeof db

// A Postgres restart drops idle pooled connections. Without a listener, node-postgres rethrows that as an
// uncaught exception and the process dies; the pool replaces the connection on the next query anyway.
// The error carries the whole pg client: log what identifies it, not that.
db.$client.on('error', (err: Error & { code?: string }) => {
  logger.warn({ code: err.code, error: err.message }, 'idle database connection lost')
})
