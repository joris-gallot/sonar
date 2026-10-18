import type { LogInput } from '../src/logs/store.ts'
import { randomUUID } from 'node:crypto'
import process from 'node:process'
import { eq } from 'drizzle-orm'
import { createSite, recordWebEvent } from '../src/analytics/store.ts'
import { auth } from '../src/auth/index.ts'
import { hasAccount, prepareSetup, SETUP_CODE_HEADER } from '../src/auth/setup.ts'
import { db } from '../src/db/index.ts'
import { containerMetric, dockerContainer, hostMetric, inboxItem, site, uptimeCheck, uptimeIncident, uptimeResult } from '../src/db/schemas/index.ts'
import { recordCrash, recordFeedback } from '../src/inbox/store.ts'
import { logger } from '../src/lib/logger.ts'
import { logStore } from '../src/logs/index.ts'
import { LOG_LEVELS } from '../src/logs/store.ts'
import { createCheck } from '../src/uptime/store.ts'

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

const UPTIME_STEP_MS = 5 * 60 * 1000

/**
 * A month of uptime results on three checks pointing at local URLs, so the dev server's live checks agree
 * with the seeded states (sonar and the web dev server up, a dead URL down) and notify nothing.
 */
async function seedUptime(): Promise<void> {
  if ((await db.select({ id: uptimeCheck.id }).from(uptimeCheck).limit(1)).length) {
    logger.info('an uptime check already exists, skipping the uptime examples')
    return
  }
  const now = Date.now()
  const checks = [
    { name: 'sonar', url: 'http://localhost:3100/health', services: null },
    { name: 'reviu.dev', url: 'http://localhost:5175/', services: null },
    // Down for the last 20 minutes, after a 25-minute outage 9 days ago and a degraded hour 3 days ago.
    { name: 'reviu-backend', url: 'http://localhost:3999/healthcheck', services: { db: 'ok', redis: 'ok' } },
  ]
  const outages = [
    { from: now - 20 * 60_000, to: undefined, status: 'down' as const, error: 'ECONNREFUSED' },
    { from: now - 9 * DAY_MS, to: now - 9 * DAY_MS + 25 * 60_000, status: 'down' as const, error: 'HTTP 503: db error' },
    { from: now - 3 * DAY_MS, to: now - 3 * DAY_MS + 60 * 60_000, status: 'degraded' as const, error: 'redis degraded' },
  ]
  let results = 0
  for (const { name, url, services } of checks) {
    const check = await createCheck({ name, url, intervalSeconds: 60, timeoutSeconds: 10 })
    const own = name === 'reviu-backend' ? outages : []
    const rows: (typeof uptimeResult.$inferInsert)[] = []
    for (let t = now - 30 * DAY_MS; t <= now; t += UPTIME_STEP_MS) {
      const outage = own.find(o => t >= o.from && t < (o.to ?? Infinity))
      // A lone failed request now and then: counted in the uptime, too short to be an incident.
      const blip = !outage && Math.random() < 0.0005
      const status = outage?.status ?? (blip ? 'down' : 'up')
      const morning = new Date(t).getHours() >= 8 && new Date(t).getHours() <= 11
      rows.push({
        checkId: check.id,
        ts: new Date(t),
        status,
        responseMs: status === 'down' ? null : Math.round(60 + Math.random() * 90 + (morning ? 80 : 0)),
        httpStatus: outage?.error.startsWith('HTTP 503') ? 503 : status === 'down' ? null : 200,
        error: outage?.error ?? (blip ? 'no answer within 10 s' : null),
        services: services && status !== 'down' ? { ...services, ...(outage && { redis: 'degraded' }) } : outage?.error.startsWith('HTTP 503') ? { db: 'error' } : null,
      })
    }
    for (let i = 0; i < rows.length; i += 1000)
      await db.insert(uptimeResult).values(rows.slice(i, i + 1000))
    results += rows.length
    for (const o of own)
      await db.insert(uptimeIncident).values({ checkId: check.id, status: o.status, startedAt: new Date(o.from), endedAt: o.to ? new Date(o.to) : null, error: o.error })
    const current = own.find(o => !o.to)
    const since = new Date(current?.from ?? own.find(o => o.to)?.to ?? now - 30 * DAY_MS)
    const status = current?.status ?? 'up'
    await db.update(uptimeCheck).set({ status, statusSince: since, streakStatus: status, streak: 2, streakSince: since, lastCheckedAt: new Date(now) }).where(eq(uptimeCheck.id, check.id))
  }
  logger.info(`inserted ${results} uptime results`)
}

const SERVERS = {
  apps: { cores: 4, memory: 8e9, disk: 160e9, containers: ['kinora-backend', 'kinora-frontend', 'kinora-postgres', 'reviu-backend', 'reviu-postgres', 'reviu-redis', 'reviu-landing', 'kinora-landing'] },
  ops: { cores: 2, memory: 4e9, disk: 80e9, containers: ['sonar', 'sonar-postgres', 'dokploy', 'dokploy-traefik', 'kaneo-app', 'docker-registry'] },
}

/** A month of server metrics: 5-minute averages, then raw 30 s scrapes for the last two days, as the compaction leaves them. */
async function seedMetrics(): Promise<void> {
  if ((await db.select({ host: hostMetric.host }).from(hostMetric).limit(1)).length) {
    logger.info('metrics already exist, skipping the metrics examples')
    return
  }
  const now = Date.now()
  const rawFrom = now - 2 * DAY_MS
  let rows = 0
  for (const [host, server] of Object.entries(SERVERS)) {
    const containers = server.containers.map((service, i) => ({ id: randomUUID().replaceAll('-', '').repeat(2), service, memory: (0.4 + Math.random()) * 1.5e8 * (service.includes('postgres') ? 2.5 : 1), cpu: 0.002 + 0.01 * Math.random() * (i < 2 ? 3 : 1) }))
    await db.insert(dockerContainer).values(containers.map(c => ({ host, containerId: c.id, name: `${c.service}-1`, service: c.service, lastSeenAt: new Date(now) })))
    const hostRows: (typeof hostMetric.$inferInsert)[] = []
    const containerRows: (typeof containerMetric.$inferInsert)[] = []
    for (let t = Math.floor((now - 30 * DAY_MS) / 300_000) * 300_000; t <= now; t += t < rawFrom ? 300_000 : 30_000) {
      const hour = new Date(t).getHours()
      // Busier in the day, a nightly backup at 3 h, and the disk filling slowly over the month.
      const day = hour >= 8 && hour <= 22 ? 1 : 0.4
      const backup = hour === 3 ? 1 : 0
      const busy = Math.min(1, 0.06 * day + 0.25 * backup + Math.random() * 0.04)
      const bucketSeconds = t < rawFrom ? 300 : 30
      hostRows.push({
        host,
        ts: new Date(t),
        bucketSeconds,
        cpu: busy,
        cores: server.cores,
        memoryUsed: server.memory * (0.45 + 0.1 * day + Math.random() * 0.03),
        memoryTotal: server.memory,
        swapUsed: 5e7 + backup * 2e8,
        swapTotal: 2e9,
        load1: server.cores * busy * 1.2,
        load5: server.cores * busy,
        load15: server.cores * busy * 0.9,
        diskUsed: server.disk * (0.38 + 0.08 * (t - now + 30 * DAY_MS) / (30 * DAY_MS)),
        diskTotal: server.disk,
        diskRead: 2e5 * day + backup * 4e7 + Math.random() * 1e5,
        diskWrite: 6e5 * day + backup * 1e7 + Math.random() * 2e5,
        netRx: 4e4 * day + backup * 5e5 + Math.random() * 2e4,
        netTx: 9e4 * day + backup * 3e6 + Math.random() * 3e4,
      })
      for (const c of containers)
        containerRows.push({ host, containerId: c.id, ts: new Date(t), bucketSeconds, cpu: c.cpu * day * (0.6 + Math.random() * 0.8), memory: c.memory * (0.95 + Math.random() * 0.1) })
    }
    for (let i = 0; i < hostRows.length; i += 1000)
      await db.insert(hostMetric).values(hostRows.slice(i, i + 1000))
    for (let i = 0; i < containerRows.length; i += 1000)
      await db.insert(containerMetric).values(containerRows.slice(i, i + 1000))
    rows += hostRows.length + containerRows.length
  }
  logger.info(`inserted ${rows} metric rows`)
}

async function seed(): Promise<void> {
  await seedAccount()
  await seedInbox()
  await seedAnalytics()
  await seedUptime()
  await seedMetrics()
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
