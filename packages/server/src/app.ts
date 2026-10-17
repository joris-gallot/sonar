import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import { alertsApi } from './api/alerts.ts'
import { inboxApi } from './api/inbox.ts'
import { logsApi } from './api/logs.ts'
import { settingsApi } from './api/settings.ts'
import { auth } from './auth/index.ts'
import { requireSession, requireSessionOrKey } from './auth/middleware.ts'
import { hasAccount } from './auth/setup.ts'
import { inboxIngest } from './ingest/inbox.ts'
import { logIngest } from './ingest/logs.ts'
import { env } from './lib/env.ts'

export const app = new Hono()
  // A private tool: robots.txt asks crawlers to stay out, this keeps out of indexes a page linked from elsewhere.
  .use(async (c, next) => {
    await next()
    c.header('X-Robots-Tag', 'noindex, nofollow')
  })
  .use(secureHeaders({
    // The SPA only talks to its own origin; inline styles come from Vue bindings and Reka UI positioning.
    contentSecurityPolicy: {
      defaultSrc: ['\'self\''],
      scriptSrc: ['\'self\''],
      styleSrc: ['\'self\'', '\'unsafe-inline\''],
      imgSrc: ['\'self\'', 'data:'],
      fontSrc: ['\'self\''],
      connectSrc: ['\'self\''],
      frameAncestors: ['\'none\''],
      baseUri: ['\'self\''],
      formAction: ['\'self\''],
    },
  }))
  .get('/health', c => c.json({ status: 'ok' }))
  // Bearer tokens, not sessions: Vector authenticates per host.
  .route('/ingest', logIngest)
  // One key per app (INBOX_APP_KEYS); the apps' backends relay their users' feedback and crashes.
  .route('/ingest', inboxIngest)
  .on(['GET', 'POST'], '/api/auth/*', c => auth.handler(c.req.raw))
  // Public: tells the UI whether to show sign-up (first visit) or sign-in.
  .get('/api/setup', async c => c.json({ needsSetup: !(await hasAccount()) }, 200))
  .use('/api/logs/*', requireSessionOrKey())
  // Agents may triage (change an item's status), not send items to Kaneo.
  .use('/api/inbox/*', requireSessionOrKey(c => c.req.method === 'PATCH'))
  .use('/api/alerts/*', requireSession)
  .use('/api/settings/*', requireSession)
  .route('/api/logs', logsApi)
  .route('/api/alerts', alertsApi)
  .route('/api/inbox', inboxApi)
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
