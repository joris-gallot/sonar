import type { LogInput } from '../src/logs/store.ts'
import { randomUUID } from 'node:crypto'
import process from 'node:process'
import { createSite, recordWebEvent } from '../src/analytics/store.ts'
import { auth } from '../src/auth/index.ts'
import { hasAccount, prepareSetup, SETUP_CODE_HEADER } from '../src/auth/setup.ts'
import { db } from '../src/db/index.ts'
import { inboxItem, site } from '../src/db/schemas/index.ts'
import { recordCrash, recordFeedback } from '../src/inbox/store.ts'
import { logger } from '../src/lib/logger.ts'
import { logStore } from '../src/logs/index.ts'
import { LOG_LEVELS } from '../src/logs/store.ts'

// Fills the dev database with a day of realistic logs to work on the UI, plus the dev account.
const HOURS = 24
const DEV_ACCOUNT = { name: 'Dev', email: 'dev@sonar.local', password: 'password123' }
const DAY_MS = 24 * 60 * 60 * 1000

const routes = ['GET /api/repos', 'GET /api/pulls/:id', 'POST /api/webhooks/github', 'GET /api/runs', 'POST /api/runs', 'GET /health']

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!
}

function requestLogs(service: string, host: string, at: number): LogInput[] {
  const requestId = randomUUID().slice(0, 8)
  const route = pick(routes)
  const duration = Math.round(5 + Math.random() ** 3 * 2000)
  const failing = Math.random() < 0.02
  const docker = { container: `${service}.1.${requestId.slice(0, 4)}`, stream: 'stdout' }
  const base = { host, service, requestId }
  const entries: LogInput[] = [
    { ...base, ts: new Date(at), level: LOG_LEVELS.info, msg: `${route} started`, attrs: { route, docker } },
  ]
  if (duration > 1200)
    entries.push({ ...base, ts: new Date(at + duration / 2), level: LOG_LEVELS.warn, msg: `slow query on ${pick(['pull_requests', 'runs', 'test_results'])}`, attrs: { durationMs: duration, docker } })
  if (failing) {
    entries.push({
      ...base,
      ts: new Date(at + duration),
      level: LOG_LEVELS.error,
      msg: pick(['GitHub API rate limit exceeded', 'connect ECONNREFUSED 10.0.1.4:5432', 'Cannot read properties of undefined (reading \'sha\')']),
      attrs: { route, err: { type: 'Error', stack: 'Error: boom\n    at handler (src/routes/pulls.ts:42:11)\n    at dispatch (node_modules/hono/dist/compose.js:22:23)' }, docker },
    })
  }
  entries.push({ ...base, ts: new Date(at + duration), level: LOG_LEVELS.info, msg: `${route} ${failing ? 500 : 200} in ${duration}ms`, attrs: { route, status: failing ? 500 : 200, durationMs: duration, docker } })
  return entries
}

async function seedAccount(): Promise<void> {
  if (await hasAccount()) {
    logger.info('an account already exists, skipping the dev account')
    return
  }
  const setupCode = await prepareSetup()
  await auth.api.signUpEmail({ body: DEV_ACCOUNT, headers: new Headers({ [SETUP_CODE_HEADER]: setupCode! }) })
  logger.info(`dev account created: ${DEV_ACCOUNT.email} / ${DEV_ACCOUNT.password}`)
}

const desktopCrash = {
  message: 'called `Option::unwrap()` on a `None` value',
  location: 'crates/git/src/diff.rs:214:38',
  backtrace: '   0: std::panicking::begin_panic_handler\n   1: core::panicking::panic\n   2: core::option::unwrap_failed\n   3: reviu_git::diff::DiffView::hunk_at\n             at crates/git/src/diff.rs:214:38\n   4: reviu_app::workspace::Workspace::render',
  os: 'macos',
  osVersion: '15.4',
  arch: 'aarch64',
  workspaceContext: { dockTab: 'changes', diffView: 'split', agent: 'claude', agentTurnRunning: true },
  recentLogs: '2026-10-17T09:12:01Z INFO opening workspace ~/code/reviu\n2026-10-17T09:12:04Z WARN diff took 812ms\n2026-10-17T09:12:05Z ERROR hunk index out of range',
}

async function seedInbox(): Promise<void> {
  // Feedback isn't grouped: seeding twice would duplicate it.
  if ((await db.select({ id: inboxItem.id }).from(inboxItem).limit(1)).length) {
    logger.info('the inbox already has items, skipping the examples')
    return
  }
  await recordFeedback('kinora', { type: 'bug', title: 'Flaky badge stays after the test is fixed', description: 'The test passed on the last 5 runs but the dashboard still shows it as flaky.', userEmail: 'sam@example.com', appVersion: '0.4.0' })
  await recordFeedback('reviu', { type: 'feature', title: 'Keyboard shortcut to jump to the next unresolved comment', description: '', userEmail: 'alex@example.com' })
  for (const appVersion of ['1.2.9', '1.3.0', '1.3.0'])
    await recordCrash('reviu', { ...desktopCrash, appVersion, happenedAt: new Date().toISOString() })
  await recordCrash('reviu', { message: 'failed to spawn the agent process: No such file or directory (os error 2)', location: 'crates/agent/src/process.rs:88:14', appVersion: '1.3.0', os: 'linux', arch: 'x86_64' })
  logger.info('inserted inbox examples')
}

const PAGES = ['/', '/', '/', '/pricing', '/download', '/blog/reviu-1-0', '/vs/github', '/changelog']
const REFERRERS = [null, null, null, 'news.ycombinator.com', 'google.com', 'github.com', 'x.com', 'reddit.com']
const CLIENTS = [
  { browser: 'chrome', os: 'Mac OS', device: 'desktop' },
  { browser: 'safari', os: 'iOS', device: 'mobile' },
  { browser: 'firefox', os: 'Linux', device: 'desktop' },
  { browser: 'chrome', os: 'Windows 10', device: 'desktop' },
  { browser: 'chrome', os: 'Android OS', device: 'mobile' },
]
const COUNTRIES = ['FR', 'FR', 'US', 'US', 'DE', 'GB', 'CA', 'JP']

/** A week of visits on a site, so the analytics pages have something to show. */
async function seedAnalytics(): Promise<void> {
  if ((await db.select({ id: site.id }).from(site).limit(1)).length) {
    logger.info('a website already exists, skipping the analytics examples')
    return
  }
  const { id } = await createSite({ name: 'reviu.dev', domains: ['reviu.dev'] })
  const now = Date.now()
  let events = 0
  for (let v = 0; v < 400; v++) {
    const at = now - Math.random() ** 1.5 * 7 * DAY_MS
    const client = pick(CLIENTS)
    const visitor = { siteId: id, visitorId: randomUUID().replaceAll('-', ''), hostname: 'reviu.dev', query: null, title: 'reviu', ...client, country: pick(COUNTRIES), language: pick(['en-US', 'fr-FR', 'de-DE']), screen: client.device === 'mobile' ? '390x844' : '1512x982' }
    const pages = 1 + Math.floor(Math.random() ** 2 * 5)
    for (let p = 0; p < pages; p++) {
      const ts = new Date(at + p * 40_000)
      await recordWebEvent({ ...visitor, ts, name: null, path: p === 0 ? pick(PAGES) : pick(PAGES.slice(3)), referrerDomain: p === 0 ? pick(REFERRERS) : null, referrerPath: null, data: null })
      events++
      if (Math.random() < 0.25) {
        await recordWebEvent({ ...visitor, ts: new Date(ts.getTime() + 5_000), name: pick(['download-hero', 'see-pricing-hero', 'download-blog-reviu-1-0']), path: '/', referrerDomain: null, referrerPath: null, data: { os: pick(['mac', 'linux', 'windows']) } })
        events++
      }
    }
  }
  logger.info(`inserted ${events} website events`)
}

async function seed(): Promise<void> {
  await seedAccount()
  await seedInbox()
  await seedAnalytics()
  const now = Date.now()
  await logStore.ensurePartitions(new Date(now - DAY_MS), new Date(now))

  const entries: LogInput[] = []
  for (let t = now - HOURS * 60 * 60 * 1000; t < now; t += 15_000 + Math.random() * 30_000) {
    // Busier during the day, plus an incident three hours ago.
    const hour = new Date(t).getHours()
    const traffic = hour >= 8 && hour <= 22 ? 3 : 1
    for (let i = 0; i < traffic; i++)
      entries.push(...requestLogs(pick(['reviu-backend', 'kinora-server']), 'apps', t + Math.random() * 10_000))
    if (Math.random() < 0.1)
      entries.push({ ts: new Date(t), host: 'ops', service: 'umami', level: LOG_LEVELS.info, msg: `prisma:query SELECT "website_id" FROM "website" WHERE "share_id" = $1`, requestId: null, attrs: {} })
    if (Math.abs(now - 3 * 60 * 60 * 1000 - t) < 4 * 60 * 1000)
      entries.push({ ts: new Date(t), host: 'apps', service: 'kinora-server', level: LOG_LEVELS.fatal, msg: 'database connection pool exhausted', requestId: null, attrs: { poolSize: 10, waiting: 48 } })
  }
  entries.push({ ts: new Date(now - 60_000), host: 'ops', service: 'dokploy-traefik', level: LOG_LEVELS.debug, msg: 'Configuration received: {"providerName":"docker","configuration":{"http":{}}}', requestId: null, attrs: {} })

  await logStore.insert(entries)
  logger.info(`inserted ${entries.length} logs`)
}

seed()
  .then(() => db.$client.end())
  .catch(async (err) => {
    logger.error({ err }, 'seed failed')
    await db.$client.end()
    process.exit(1)
  })
