import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { logsApi } from './api/logs.ts'
import { logIngest } from './ingest/logs.ts'
import { env } from './lib/env.ts'

// The /api routes have no auth: the UI is only reachable on the tailnet.
export const app = new Hono()
  .get('/health', c => c.json({ status: 'ok' }))
  .route('/ingest', logIngest)
  .route('/api/logs', logsApi)

export type AppType = typeof app

// Registered after the API so its routes always win; any other GET falls back to the SPA shell.
if (env.WEB_DIST_DIR) {
  const root = env.WEB_DIST_DIR
  app.use('*', serveStatic({ root }))
  app.get('*', async (c, next) => {
    if (c.req.path.startsWith('/api/') || c.req.path.startsWith('/ingest/'))
      return next()
    return serveStatic({ root, path: 'index.html' })(c, next)
  })
}
