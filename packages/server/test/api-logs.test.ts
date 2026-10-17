import type { ClientResponse } from 'hono/client'
import type { LogInput } from '../src/logs/store.ts'
import { sql } from 'drizzle-orm'
import { testClient } from 'hono/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bucketSize } from '../src/api/logs.ts'
import { app } from '../src/app.ts'
import { db } from '../src/db/index.ts'
import { logStore } from '../src/logs/index.ts'
import { LOG_LEVELS } from '../src/logs/store.ts'
import { sessionCookie } from './auth-helpers.ts'

const at = (time: string): Date => new Date(`2026-10-16T${time}Z`)
const range = { from: '2026-10-16T00:00:00Z', to: '2026-10-16T23:59:59Z' }

function log(overrides: Partial<LogInput> = {}): LogInput {
  return { ts: at('12:00:00'), host: 'apps', service: 'reviu-backend', level: LOG_LEVELS.info, msg: 'ok', requestId: null, attrs: {}, ...overrides }
}

let api: ReturnType<typeof testClient<typeof app>>['api']['logs']

type OkBody<R> = R extends ClientResponse<infer T, 200, 'json'> ? T : never

async function ok<R extends ClientResponse<unknown, number, 'json'>>(request: Promise<R>): Promise<OkBody<R>> {
  const res = await request
  expect(res.status).toBe(200)
  return res.json() as Promise<OkBody<R>>
}

beforeAll(async () => {
  await logStore.ensurePartitions(at('00:00:00'), at('00:00:00'))
  api = testClient(app, undefined, undefined, { headers: { cookie: await sessionCookie() } }).api.logs
})

beforeEach(async () => {
  await db.execute(sql`TRUNCATE logs`)
})

afterAll(async () => {
  await db.$client.end()
})

describe('logs API', () => {
  it('lists entries page by page through the cursor', async () => {
    await logStore.insert(Array.from({ length: 3 }, (_, i) => log({ ts: at(`12:00:0${i}`), msg: `log ${i}` })))

    const first = await ok(api.$get({ query: { ...range, limit: '2' } }))
    expect(first.entries.map(e => e.msg)).toEqual(['log 2', 'log 1'])

    const second = await ok(api.$get({ query: { ...range, limit: '2', cursor: first.nextCursor! } }))
    expect(second.entries.map(e => e.msg)).toEqual(['log 0'])
    expect(second.nextCursor).toBeNull()
  })

  it('pages oldest first when asked', async () => {
    await logStore.insert(Array.from({ length: 3 }, (_, i) => log({ ts: at(`12:00:0${i}`), msg: `log ${i}` })))

    const first = await ok(api.$get({ query: { ...range, limit: '2', order: 'asc' } }))
    expect(first.entries.map(e => e.msg)).toEqual(['log 0', 'log 1'])

    const second = await ok(api.$get({ query: { ...range, limit: '2', order: 'asc', cursor: first.nextCursor! } }))
    expect(second.entries.map(e => e.msg)).toEqual(['log 2'])
  })

  it('applies repeated service filters', async () => {
    await logStore.insert([log({ service: 'a' }), log({ service: 'b' }), log({ service: 'c' })])

    const body = await ok(api.$get({ query: { ...range, service: ['a', 'c'] } }))
    expect(body.entries.map(e => e.service).sort()).toEqual(['a', 'c'])
  })

  it('rejects invalid ranges', async () => {
    expect((await api.$get({ query: { from: range.to, to: range.from } })).status).toBe(400)
    expect((await api.$get({ query: { from: '2026-09-01T00:00:00Z', to: range.to } })).status).toBe(400)
    expect((await api.$get({ query: { from: 'yesterday', to: range.to } })).status).toBe(400)
  })

  it('counts logs per bucket and level', async () => {
    await logStore.insert([
      log({ ts: at('12:00:10'), level: LOG_LEVELS.info }),
      log({ ts: at('12:00:20'), level: LOG_LEVELS.info }),
      log({ ts: at('12:00:30'), level: LOG_LEVELS.error }),
      log({ ts: at('15:00:00'), level: LOG_LEVELS.warn }),
    ])

    const body = await ok(api.histogram.$get({ query: range }))
    expect(body.bucketMs).toBe(30 * 60 * 1000)
    expect(body.buckets).toEqual([
      { start: '2026-10-16T12:00:00.000Z', levels: { 30: 2, 50: 1 } },
      { start: '2026-10-16T15:00:00.000Z', levels: { 40: 1 } },
    ])
  })

  it('lists the services and hosts seen in the range', async () => {
    await logStore.insert([log({ service: 'b', host: 'ops' }), log({ service: 'a' }), log({ service: 'a' })])

    expect(await ok(api.facets.$get({ query: range }))).toEqual({ services: ['a', 'b'], hosts: ['apps', 'ops'] })
  })

  it('narrows each facet by the other selection', async () => {
    await logStore.insert([log({ service: 'b', host: 'ops' }), log({ service: 'a' }), log({ service: 'c', host: 'ops' })])

    expect(await ok(api.facets.$get({ query: { ...range, host: 'ops' } }))).toEqual({ services: ['b', 'c'], hosts: ['apps', 'ops'] })
    expect(await ok(api.facets.$get({ query: { ...range, service: ['a', 'b'] } }))).toEqual({ services: ['a', 'b', 'c'], hosts: ['apps', 'ops'] })
    expect(await ok(api.facets.$get({ query: { ...range, service: 'a' } }))).toEqual({ services: ['a', 'b', 'c'], hosts: ['apps'] })
  })
})

describe('bucketSize', () => {
  it('picks the smallest round step giving at most ~80 buckets', () => {
    expect(bucketSize(new Date(0), new Date(15 * 60 * 1000))).toBe(30 * 1000)
    expect(bucketSize(new Date(0), new Date(60 * 60 * 1000))).toBe(60 * 1000)
    expect(bucketSize(new Date(0), new Date(7 * 24 * 60 * 60 * 1000))).toBe(3 * 60 * 60 * 1000)
  })
})
