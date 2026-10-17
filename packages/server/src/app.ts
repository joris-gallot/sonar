import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { alertsApi } from './api/alerts.ts'
import { logsApi } from './api/logs.ts'
import { settingsApi } from './api/settings.ts'
import { auth } from './auth/index.ts'
import { requireSession, requireSessionOrReadKey } from './auth/middleware.ts'
import { hasAccount } from './auth/setup.ts'
import { logIngest } from './ingest/logs.ts'
import { env } from './lib/env.ts'

export const app = new Hono()
  .get('/health', c => c.json({ status: 'ok' }))
  // Bearer tokens, not sessions: Vector authenticates per host.
  .route('/ingest', logIngest)
  .on(['GET', 'POST'], '/api/auth/*', c => auth.handler(c.req.raw))
  // Public: tells the UI whether to show sign-up (first visit) or sign-in.
  .get('/api/setup', async c => c.json({ needsSetup: !(await hasAccount()) }, 200))
  .use('/api/logs/*', requireSessionOrReadKey)
  .use('/api/alerts/*', requireSession)
  .use('/api/settings/*', requireSession)
  .route('/api/logs', logsApi)
  .route('/api/alerts', alertsApi)
  .route('/api/settings', settingsApi)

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
