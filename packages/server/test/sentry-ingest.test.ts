import { Buffer } from 'node:buffer'
import { gzipSync } from 'node:zlib'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { app } from '../src/app.ts'
import { db } from '../src/db/index.ts'
import { sessionCookie } from './auth-helpers.ts'

let cookie: string
let project: { id: number, dsn: string }
let key: string

function envelope(events: object[], extra: string[] = []): string {
  return [
    JSON.stringify({ event_id: (events[0] as { event_id?: string })?.event_id, sent_at: new Date().toISOString() }),
    ...extra,
    ...events.flatMap((e) => {
      const payload = JSON.stringify(e)
      return [JSON.stringify({ type: 'event', length: Buffer.byteLength(payload) }), payload]
    }),
  ].join('\n')
}

function post(path: string, body: string | Buffer, headers: Record<string, string> = {}) {
  return app.request(path, { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8', ...headers }, body })
}

let n = 0
const event = (extra: object = {}) => ({ event_id: `${(++n).toString(16).padStart(32, '0')}`, level: 'error', exception: { values: [{ type: 'Error', value: 'boom' }] }, ...extra })

async function events() {
  const res = await app.request(`/api/errors/events?project=${project.id}`, { headers: { cookie } })
  return res.json() as Promise<{ title: string, eventId: string }[]>
}

beforeAll(async () => {
  cookie = await sessionCookie()
})

beforeEach(async () => {
  await db.execute(sql`TRUNCATE error_project CASCADE`)
  const res = await app.request('/api/errors/projects', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ name: 'reviu-backend' }) })
  project = await res.json() as typeof project
  key = new URL(project.dsn).username
})

afterAll(async () => {
  await db.$client.end()
})

describe('sentry ingest', () => {
  it('gives each project a DSN pointing at this server', () => {
    expect(project.dsn).toMatch(new RegExp(`^http://[0-9a-f]{32}@localhost:5175/${project.id}$`))
  })

  it('stores error events from an envelope authenticated by the X-Sentry-Auth header', async () => {
    const e = event()
    const res = await post(`/api/${project.id}/envelope/`, envelope([e]), { 'x-sentry-auth': `Sentry sentry_version=7, sentry_client=sentry.javascript.node/10.0.0, sentry_key=${key}` })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: e.event_id })
    expect(await events()).toMatchObject([{ title: 'Error: boom', eventId: e.event_id }])
  })

  it('accepts browser auth in the query string and from the envelope DSN, with CORS headers', async () => {
    const browser = await post(`/api/${project.id}/envelope/?sentry_key=${key}&sentry_version=7`, envelope([event()]), { origin: 'https://reviu.dev' })
    expect(browser.status).toBe(200)
    expect(browser.headers.get('access-control-allow-origin')).toBe('*')
    expect(browser.headers.get('access-control-expose-headers')).toContain('X-Sentry-Rate-Limits')

    const e = event()
    const dsnOnly = [JSON.stringify({ event_id: e.event_id, dsn: project.dsn }), JSON.stringify({ type: 'event' }), JSON.stringify(e)].join('\n')
    expect((await post(`/api/${project.id}/envelope/`, dsnOnly)).status).toBe(200)

    const preflight = await app.request(`/api/${project.id}/envelope/`, { method: 'OPTIONS' })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-headers')).toContain('X-Sentry-Auth')
    expect(await events()).toHaveLength(2)
  })

  it('decompresses gzip, stores a retried envelope once and drops non-error items', async () => {
    const e = event()
    const session = [JSON.stringify({ type: 'session' }), JSON.stringify({ sid: 'x', status: 'ok' })]
    const body = gzipSync(envelope([e], session))
    for (let i = 0; i < 2; i++) {
      const res = await post(`/api/${project.id}/envelope/?sentry_key=${key}`, body, { 'content-encoding': 'gzip' })
      expect(res.status).toBe(200)
    }
    expect(await events()).toHaveLength(1)
  })

  it('takes the legacy store endpoint', async () => {
    const res = await post(`/api/${project.id}/store/?sentry_key=${key}`, JSON.stringify(event({ exception: undefined, message: 'legacy' })))
    expect(res.status).toBe(200)
    expect(await events()).toMatchObject([{ title: 'legacy' }])
  })

  it('refuses missing or wrong keys and malformed envelopes, with the reason in X-Sentry-Error', async () => {
    const body = envelope([event()])
    expect((await post(`/api/${project.id}/envelope/`, body)).status).toBe(403)
    const wrong = await post(`/api/${project.id}/envelope/?sentry_key=${'0'.repeat(32)}`, body)
    expect(wrong.status).toBe(401)
    expect(wrong.headers.get('x-sentry-error')).toBe('invalid DSN')
    expect((await post(`/api/${project.id + 1}/envelope/?sentry_key=${key}`, body)).status).toBe(401)
    expect((await post(`/api/${project.id}/envelope/?sentry_key=${key}`, 'garbage')).status).toBe(400)
  })

  it('rate-limits a project the way Sentry SDKs understand', async () => {
    const batch = Array.from({ length: 120 }, () => event())
    expect((await post(`/api/${project.id}/envelope/?sentry_key=${key}`, envelope(batch))).status).toBe(200)

    const limited = await post(`/api/${project.id}/envelope/?sentry_key=${key}`, envelope([event()]))
    expect(limited.status).toBe(429)
    expect(limited.headers.get('x-sentry-rate-limits')).toMatch(/^\d+:error;default:project$/)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  it('keeps the projects API behind a session', async () => {
    expect((await app.request('/api/errors/projects')).status).toBe(401)
  })

  it('groups events into issues, counting each event once', async () => {
    const frames = [{ function: 'getPull', filename: 'src/routes/pulls.ts', lineno: 42, in_app: true }]
    const a = event({ exception: { values: [{ type: 'TypeError', value: 'reading \'sha\'', stacktrace: { frames } }] } })
    const b = event({ exception: { values: [{ type: 'TypeError', value: 'reading \'head\'', stacktrace: { frames } }] }, release: 'app@2' })
    const other = event({ exception: { values: [{ type: 'RangeError', value: 'too big' }] } })
    for (const e of [a, b, a, other])
      await post(`/api/${project.id}/envelope/?sentry_key=${key}`, envelope([e]))

    const { issues, counts } = await (await app.request('/api/errors/issues', { headers: { cookie } })).json() as { issues: { id: number, title: string, count: number, releases: string[], projectName: string }[], counts: object }
    expect(issues.map(i => [i.title, i.count])).toEqual([['RangeError: too big', 1], ['TypeError: reading \'sha\'', 2]])
    expect(issues[1]).toMatchObject({ releases: ['app@2'], projectName: 'reviu-backend' })
    expect(counts).toEqual({ unresolved: 2, resolved: 0, ignored: 0 })

    const detail = await (await app.request(`/api/errors/issues/${issues[1]!.id}`, { headers: { cookie } })).json() as { events: unknown[], latest: { payload: { release: string } }, daily: { count: number }[] }
    expect(detail.events).toHaveLength(2)
    expect(detail.latest.payload.release).toBe('app@2')
    expect(detail.daily.reduce((sum, d) => sum + d.count, 0)).toBe(2)
  })

  it('reopens a resolved issue on a new event and keeps ignored ones ignored', async () => {
    const e = () => event({ exception: { values: [{ type: 'Error', value: 'flaky' }] } })
    await post(`/api/${project.id}/envelope/?sentry_key=${key}`, envelope([e()]))
    const list = async () => (await (await app.request('/api/errors/issues', { headers: { cookie } })).json() as { issues: { id: number, status: string, resolvedAt: string | null }[] }).issues
    const [issue] = await list()
    const patch = (status: string) => app.request(`/api/errors/issues/${issue!.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ status }) })

    expect((await (await patch('resolved')).json() as { resolvedAt: string | null }).resolvedAt).not.toBeNull()
    await post(`/api/${project.id}/envelope/?sentry_key=${key}`, envelope([e()]))
    expect((await list())[0]).toMatchObject({ status: 'unresolved', resolvedAt: null })

    await patch('ignored')
    await post(`/api/${project.id}/envelope/?sentry_key=${key}`, envelope([e()]))
    expect((await list())[0]).toMatchObject({ status: 'ignored' })
  })
})
