import type { ProbeResult } from '../src/uptime/probe.ts'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { app } from '../src/app.ts'
import { db } from '../src/db/index.ts'
import { probe } from '../src/uptime/probe.ts'
import { runCheck } from '../src/uptime/scheduler.ts'
import { nextState } from '../src/uptime/state.ts'
import { getCheck } from '../src/uptime/store.ts'
import { sessionCookie } from './auth-helpers.ts'

let cookie: string

function fakeFetch(res: Response | Error) {
  return (async () => {
    if (res instanceof Error)
      throw res
    return res
  }) as unknown as typeof fetch
}

describe('probe', () => {
  it('reads the healthcheck body when there is one', async () => {
    expect(await probe('https://a.test/healthcheck', 5, fakeFetch(Response.json({ status: 'ok', services: { db: { status: 'ok' } } }))))
      .toMatchObject({ status: 'up', httpStatus: 200, error: null, services: { db: 'ok' } })
    expect(await probe('https://a.test/healthcheck', 5, fakeFetch(Response.json({ status: 'degraded', services: { db: { status: 'ok' }, redis: { status: 'degraded' } } }))))
      .toMatchObject({ status: 'degraded', error: 'redis degraded' })
    expect(await probe('https://a.test/healthcheck', 5, fakeFetch(Response.json({ status: 'error', services: { db: { status: 'error' } } }, { status: 503 }))))
      .toMatchObject({ status: 'down', httpStatus: 503, error: 'HTTP 503: db error' })
  })

  it('goes by the HTTP status for anything else', async () => {
    expect(await probe('https://a.test', 5, fakeFetch(new Response('<html>', { headers: { 'content-type': 'text/html' } })))).toMatchObject({ status: 'up', services: null })
    expect(await probe('https://a.test', 5, fakeFetch(Response.json({ status: 'whatever' })))).toMatchObject({ status: 'up' })
    expect(await probe('https://a.test', 5, fakeFetch(new Response('Bad gateway', { status: 502 })))).toMatchObject({ status: 'down', error: 'HTTP 502' })
  })

  it('names network failures and timeouts', async () => {
    const refused = new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })
    expect(await probe('https://a.test', 5, fakeFetch(refused))).toMatchObject({ status: 'down', responseMs: null, error: 'ECONNREFUSED' })
    expect(await probe('https://a.test', 5, fakeFetch(new DOMException('timed out', 'TimeoutError')))).toMatchObject({ error: 'no answer within 5 s' })
  })
})

describe('nextState', () => {
  const t = (s: number) => new Date(Date.UTC(2026, 9, 18, 12, 0, s))
  const pending = { status: 'pending' as const, statusSince: null, streakStatus: null, streak: 0, streakSince: null }

  it('believes up at once, and a failure only when it happens twice in a row', () => {
    const up = nextState(pending, 'up', t(0))
    expect(up.transition).toEqual({ from: 'pending', to: 'up', at: t(0) })

    const blip = nextState(up.state, 'down', t(60))
    expect(blip.transition).toBeUndefined()
    expect(nextState(blip.state, 'up', t(120)).transition).toBeUndefined()

    const down = nextState(blip.state, 'down', t(120))
    expect(down.transition).toEqual({ from: 'up', to: 'down', at: t(60) })
    expect(down.state).toMatchObject({ status: 'down', statusSince: t(60) })

    expect(nextState(down.state, 'up', t(180)).transition).toEqual({ from: 'down', to: 'up', at: t(180) })
  })
})

describe('uptime checks', () => {
  const result = (status: ProbeResult['status'], extra: Partial<ProbeResult> = {}): ProbeResult => ({ status, responseMs: 120, httpStatus: status === 'down' ? 503 : 200, error: status === 'down' ? 'HTTP 503' : null, services: null, ...extra })

  async function createCheck(name = 'reviu-backend') {
    const res = await app.request('/api/uptime/checks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name, url: 'https://api.reviu.test/healthcheck', intervalSeconds: 60, timeoutSeconds: 10 }),
    })
    expect(res.status).toBe(201)
    return (await res.json()) as { id: number }
  }

  async function run(id: number, outcome: ProbeResult) {
    const messages: string[] = []
    await runCheck((await getCheck(id))!, async () => outcome, async (m) => {
      messages.push(m)
    })
    return messages
  }

  beforeAll(async () => {
    cookie = await sessionCookie()
  })

  beforeEach(async () => {
    await db.execute(sql`TRUNCATE uptime_check CASCADE`)
  })

  afterAll(async () => {
    await db.$client.end()
  })

  it('opens an incident on the second failure, closes it when the check is back, and notifies both', async () => {
    const { id } = await createCheck()
    expect(await run(id, result('up'))).toEqual([])
    expect(await run(id, result('down'))).toEqual([])
    const down = await run(id, result('down'))
    expect(down).toHaveLength(1)
    expect(down[0]).toContain('🔴 <b>reviu-backend</b> is down')
    expect(down[0]).toContain('HTTP 503')
    const back = await run(id, result('up'))
    expect(back[0]).toMatch(/🟢 <b>reviu-backend<\/b> is back up after \d+ s \(was down\)/)

    const detail = await (await app.request(`/api/uptime/checks/${id}`, { headers: { cookie } })).json() as { incidents: { status: string, endedAt: string | null, error: string }[], responses: { total: number }[] }
    expect(detail.incidents).toHaveLength(1)
    expect(detail.incidents[0]).toMatchObject({ status: 'down', error: 'HTTP 503' })
    expect(detail.incidents[0]!.endedAt).not.toBeNull()
    expect(detail.responses.reduce((n, r) => n + r.total, 0)).toBe(4)
  })

  it('lists checks with their state, uptime and days', async () => {
    const { id } = await createCheck()
    await run(id, result('up', { services: { db: 'ok' } }))
    await run(id, result('degraded', { error: 'redis degraded', services: { db: 'ok', redis: 'degraded' } }))
    await run(id, result('degraded', { error: 'redis degraded', services: { db: 'ok', redis: 'degraded' } }))
    await run(id, result('down'))

    const res = await app.request('/api/uptime/checks?tz=Europe/Paris', { headers: { cookie } })
    const [check] = await res.json() as any[]
    expect(check).toMatchObject({ name: 'reviu-backend', status: 'degraded', uptime24h: 0.75, uptime30d: 0.75, avgResponseMs: 120, last: { status: 'down', error: 'HTTP 503' } })
    expect(check.days).toHaveLength(1)
    expect(check.days[0]).toMatchObject({ total: 4, down: 1, degraded: 2, outage: 'degraded' })
  })

  it('validates checks and keeps their management to sessions', async () => {
    const bad = await app.request('/api/uptime/checks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'x', url: 'ftp://x.test', intervalSeconds: 60, timeoutSeconds: 90 }),
    })
    expect(bad.status).toBe(400)
    await createCheck()
    expect((await app.request('/api/uptime/checks', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ name: 'reviu-backend', url: 'https://x.test', intervalSeconds: 60, timeoutSeconds: 10 }) })).status).toBe(409)
    expect((await app.request('/api/uptime/checks')).status).toBe(401)
  })
})
