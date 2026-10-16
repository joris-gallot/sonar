import { Hono } from 'hono'
import { logsApi } from './api/logs.ts'
import { logIngest } from './ingest/logs.ts'

// The /api routes have no auth: the UI is only reachable on the tailnet.
export const app = new Hono()
  .get('/health', c => c.json({ status: 'ok' }))
  .route('/ingest', logIngest)
  .route('/api/logs', logsApi)

export type AppType = typeof app
