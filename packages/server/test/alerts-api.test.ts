import type { ClientResponse } from 'hono/client'
import { sql } from 'drizzle-orm'
import { testClient } from 'hono/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { app } from '../src/app.ts'
import { db } from '../src/db/index.ts'
import { sessionCookie } from './auth-helpers.ts'

type OkBody<R> = R extends ClientResponse<infer T, 200 | 201, 'json'> ? T : never

async function ok<R extends ClientResponse<unknown, number, 'json'>>(request: Promise<R>): Promise<OkBody<R>> {
  const res = await request
  expect(res.status).toBeLessThan(300)
  return res.json() as Promise<OkBody<R>>
}

let client: ReturnType<typeof testClient<typeof app>>['api']

const thresholdRule = {
  name: 'Errors on reviu',
  enabled: true,
  kind: 'threshold' as const,
  filters: { services: ['reviu-backend'], minLevel: 50 },
  threshold: 5,
  windowMinutes: 10,
  cooldownMinutes: 30,
}

beforeAll(async () => {
  client = testClient(app, undefined, undefined, { headers: { cookie: await sessionCookie() } }).api
})

beforeEach(async () => {
  await db.execute(sql`TRUNCATE alert_rule, alert_event, setting`)
})

afterAll(async () => {
  await db.$client.end()
})

describe('alert rules API', () => {
  it('creates, lists, updates and deletes rules', async () => {
    const created = await ok(client.alerts.rules.$post({ json: thresholdRule }))
    expect(created).toMatchObject({ name: 'Errors on reviu', lastFiredAt: null })

    const updated = await ok(client.alerts.rules[':id'].$put({ param: { id: created.id }, json: { ...thresholdRule, enabled: false } }))
    expect(updated.enabled).toBe(false)
    expect((await ok(client.alerts.rules.$get())).map(r => r.id)).toEqual([created.id])

    await ok(client.alerts.rules[':id'].$delete({ param: { id: created.id } }))
    expect(await ok(client.alerts.rules.$get())).toEqual([])
    expect((await client.alerts.rules[':id'].$delete({ param: { id: created.id } })).status).toBe(404)
  })

  it('takes silence rules on any filters, hosts included', async () => {
    const created = await ok(client.alerts.rules.$post({ json: { ...thresholdRule, kind: 'silence', filters: { hosts: ['apps'] } } }))
    expect(created).toMatchObject({ kind: 'silence', filters: { hosts: ['apps'] } })
  })

  it('takes server alerts with one metric and a percentage', async () => {
    const disk = { ...thresholdRule, name: 'Disk', kind: 'metric' as const, metric: 'disk' as const, filters: { hosts: ['apps'] }, threshold: 85 }
    const created = await ok(client.alerts.rules.$post({ json: disk }))
    expect(created).toMatchObject({ kind: 'metric', metric: 'disk', threshold: 85 })
    expect((await client.alerts.rules.$post({ json: { ...disk, threshold: 120 } })).status).toBe(400)
    expect((await client.alerts.rules.$post({ json: { ...disk, metric: null } })).status).toBe(400)
    // A log rule never keeps a metric.
    expect((await client.alerts.rules.$post({ json: { ...thresholdRule, metric: 'cpu' } })).status).toBe(400)
  })

  it('lists the alert history', async () => {
    await db.execute(sql`INSERT INTO alert_event (rule_name, kind, summary, delivered, error) VALUES ('Old rule', 'threshold', '3 logs', false, 'Telegram is not configured')`)
    const events = await ok(client.alerts.events.$get({ query: {} }))
    expect(events).toMatchObject([{ ruleName: 'Old rule', delivered: false, error: 'Telegram is not configured' }])
  })
})

describe('telegram settings API', () => {
  it('never returns the bot token and keeps it when only the chat changes', async () => {
    expect(await ok(client.settings.telegram.$get())).toEqual({ configured: false })

    const saved = await ok(client.settings.telegram.$put({ json: { botToken: '123456:ABC-def_ghij', chatId: '42' } }))
    expect(saved).toEqual({ configured: true, chatId: '42', botTokenHint: '…ghij' })

    const moved = await ok(client.settings.telegram.$put({ json: { chatId: '-100123' } }))
    expect(moved).toEqual({ configured: true, chatId: '-100123', botTokenHint: '…ghij' })
  })

  it('rejects malformed tokens and refuses a test before setup', async () => {
    expect((await client.settings.telegram.$put({ json: { botToken: 'not-a-token', chatId: '42' } })).status).toBe(400)
    expect((await client.settings.telegram.$put({ json: { chatId: '42' } })).status).toBe(400)
    expect((await client.settings.telegram.test.$post()).status).toBe(400)
  })

  it('requires a session', async () => {
    expect((await app.request('/api/settings/telegram')).status).toBe(401)
    expect((await app.request('/api/alerts/rules')).status).toBe(401)
  })
})
