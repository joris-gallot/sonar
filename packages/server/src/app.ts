import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import { alertsApi } from './api/alerts.ts'
import { analyticsApi } from './api/analytics.ts'
import { errorsApi } from './api/errors.ts'
import { inboxApi } from './api/inbox.ts'
import { logsApi } from './api/logs.ts'
import { searchConsoleApi } from './api/search-console.ts'
import { serversApi } from './api/servers.ts'
import { settingsApi } from './api/settings.ts'
import { uptimeApi } from './api/uptime.ts'
import { auth } from './auth/index.ts'
import { requireSession, requireSessionOrKey } from './auth/middleware.ts'
import { hasAccount } from './auth/setup.ts'
import { analyticsIngest } from './ingest/analytics.ts'
import { containerIngest } from './ingest/containers.ts'
import { inboxIngest } from './ingest/inbox.ts'
import { logIngest } from './ingest/logs.ts'
import { metricIngest } from './ingest/metrics.ts'
import { logRejections } from './ingest/rejections.ts'
import { sentryUpload } from './ingest/sentry-upload.ts'
import { sentryIngest } from './ingest/sentry.ts'
import { env } from './lib/env.ts'
import { mcpRoute } from './mcp/route.ts'
import { createSearchConsole } from './search-console/google.ts'

export const app = new Hono()
  // Sites embed the tracker from their own origin. Registered before secureHeaders so this runs after it.
  .use('/script.js', async (c, next) => {
    await next()
    c.header('Cross-Origin-Resource-Policy', 'cross-origin')
  })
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
  // Public ingest (not /ingest/logs, which would log its own batches): refused requests are logged.
  .use('/ingest/events', logRejections)
  .use('/ingest/feedback', logRejections)
  .use('/ingest/crashes', logRejections)
  .use('/api/:projectId{[0-9]+}/*', logRejections)
  // Bearer tokens, not sessions: Vector authenticates per host.
  .route('/ingest', logIngest)
  .route('/ingest', metricIngest)
  .route('/ingest', containerIngest)
  // One key per app (INBOX_APP_KEYS); the apps' backends relay their users' feedback and crashes.
  .route('/ingest', inboxIngest)
  // Public website tracker (/script.js) and its ingest (/ingest/events), for the sites' visitors.
  .route('/', analyticsIngest)
  .on(['GET', 'POST'], '/api/auth/*', c => auth.handler(c.req.raw))
  // Sentry SDKs post to /api/<project id>/envelope/: authenticated by the DSN's public key.
  .route('/api', sentryIngest)
  // Source map uploads from sentry-cli (bundler plugins), authenticated by a sonar API key.
  .route('/api/0', sentryUpload)
  // Public: tells the UI whether to show sign-up (first visit) or sign-in.
  .get('/api/setup', async c => c.json({ needsSetup: !(await hasAccount()) }, 200))
  .use('/api/logs/*', requireSessionOrKey())
  // Agents may triage (change an item's status), not send items to Kaneo.
  .use('/api/inbox/*', requireSessionOrKey(c => c.req.method === 'PATCH'))
  .use('/api/alerts/*', requireSession)
  // Agents may triage issues (change their status), not manage projects.
  .use('/api/errors/*', requireSessionOrKey(c => c.req.method === 'PATCH' && c.req.path.startsWith('/api/errors/issues/')))
  .use('/api/traffic/*', requireSessionOrKey())
  .use('/api/uptime/*', requireSessionOrKey())
  .use('/api/servers/*', requireSessionOrKey())
  .use('/api/search-console/*', requireSessionOrKey())
  .use('/api/settings/*', requireSession)
  .route('/api/logs', logsApi)
  .route('/api/alerts', alertsApi)
  .route('/api/inbox', inboxApi)
  .route('/api/errors', errorsApi)
  .route('/api/traffic', analyticsApi)
  .route('/api/uptime', uptimeApi)
  .route('/api/servers', serversApi)
  .route('/api/search-console', searchConsoleApi(env.GOOGLE_SERVICE_ACCOUNT_JSON ? createSearchConsole(env.GOOGLE_SERVICE_ACCOUNT_JSON) : null))
  .route('/api/settings', settingsApi)

export type AppType = typeof app

// Outside AppType: the MCP tools call the API above through the client typed from it.
app.route('/mcp', mcpRoute(request => app.fetch(request)))

// Registered after the API so its routes always win; any other GET falls back to the SPA shell.
if (env.WEB_DIST_DIR) {
  const root = env.WEB_DIST_DIR
  app.use('*', serveStatic({
    root,
    // Built assets have content hashes in their names; everything else must be revalidated so a deploy shows up.
    onFound: (path, c) => {
      c.header('Cache-Control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
    },
  }))
  // A missing chunk (an old build's) is a 404, never the SPA shell, and must not be cached by the CDN.
  app.get('/assets/*', c => c.text('Not found', 404, { 'Cache-Control': 'no-store' }))
  app.get('*', async (c, next) => {
    if (c.req.path.startsWith('/api/') || c.req.path.startsWith('/ingest/'))
      return next()
    c.header('Cache-Control', 'no-cache')
    return serveStatic({ root, path: 'index.html' })(c, next)
  })
}
