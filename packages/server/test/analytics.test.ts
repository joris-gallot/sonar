import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { deleteWebEventsBefore } from '../src/analytics/store.ts'
import { app } from '../src/app.ts'
import { db } from '../src/db/index.ts'
import { sessionCookie } from './auth-helpers.ts'

const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const SITE_ID = '4da481f3-4f4e-4aa1-a3b3-3d4ab7602bb8'

let cookie: string

async function track(payload: object, headers: Record<string, string> = {}, type = 'event'): Promise<Response> {
  return app.request('/ingest/events', {
    method: 'POST',
    headers: { 'content-type': 'text/plain', 'user-agent': CHROME_MAC, 'x-forwarded-for': '203.0.113.7', 'cf-ipcountry': 'FR', ...headers },
    body: JSON.stringify({ type, payload: { website: SITE_ID, hostname: 'reviu.dev', url: 'https://reviu.dev/pricing?ref=hn', referrer: 'https://news.ycombinator.com/item?id=1', title: 'Pricing', language: 'fr-FR', screen: '1512x982', ...payload } }),
  })
}

async function get(path: string) {
  const res = await app.request(path, { headers: { cookie } })
  const text = await res.text()
  if (res.status >= 500)
    throw new Error(`${path} -> ${res.status} ${text}`)
  return { status: res.status, body: JSON.parse(text) as any }
}

function range() {
  const now = Date.now()
  return `from=${new Date(now - 3600_000).toISOString()}&to=${new Date(now + 60_000).toISOString()}&tz=Europe/Paris`
}

beforeAll(async () => {
  cookie = await sessionCookie()
})

beforeEach(async () => {
  await db.execute(sql`TRUNCATE site CASCADE`)
  await app.request('/api/traffic/sites', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ id: SITE_ID, name: 'reviu.dev', domains: ['reviu.dev'] }) })
})

afterAll(async () => {
  await db.$client.end()
})

describe('tracker', () => {
  it('serves the script so other sites can load it', async () => {
    const res = await app.request('/script.js')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('javascript')
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    expect(await res.text()).toContain('data-umami-event')
  })
})

describe('event ingest', () => {
  it('stores pageviews and events without cookies: path, referrer, client, country, one visit', async () => {
    expect((await track({})).status).toBe(200)
    await track({ url: 'https://reviu.dev/download' })
    await track({ name: 'download-hero', data: { os: 'mac', nested: { a: 1 } } })

    const rows = (await db.execute<any>(sql`SELECT * FROM web_event ORDER BY id`)).rows
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ path: '/pricing', query: 'ref=hn', referrer_domain: 'news.ycombinator.com', browser: 'chrome', os: 'Mac OS', device: 'desktop', country: 'FR', name: null })
    expect(new Set(rows.map(r => r.visit_id)).size).toBe(1)
    expect(rows[2]).toMatchObject({ name: 'download-hero', data: { os: 'mac', nested: '{"a":1}' } })
    expect(rows[0].visitor_id).toMatch(/^[0-9a-f]{32}$/)
  })

  it('tells visitors apart and ignores bots, identities, other domains and unknown sites', async () => {
    await track({})
    await track({ screen: '390x844' }, { 'user-agent': SAFARI_IPHONE, 'x-forwarded-for': '198.51.100.2', 'cf-ipcountry': 'XX' }).then(r => expect(r.status).toBe(200))
    expect((await track({}, { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' })).status).toBe(200)
    expect((await track({}, {}, 'identify')).status).toBe(200)
    expect((await track({ hostname: 'evil.test' })).status).toBe(403)
    expect((await track({ website: '00000000-0000-4000-8000-000000000000' })).status).toBe(404)
    expect((await app.request('/ingest/events', { method: 'POST', body: 'nope' })).status).toBe(400)

    const rows = (await db.execute<any>(sql`SELECT visitor_id, device, country FROM web_event ORDER BY id`)).rows
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatchObject({ device: 'mobile', country: null })
    expect(rows[0].visitor_id).not.toBe(rows[1].visitor_id)
  })

  it('counts native apps that name themselves, not scripts', async () => {
    expect((await track({ name: 'app_started' }, { 'user-agent': 'Reviu/1.4.0 (macos)' })).status).toBe(200)
    await track({}, { 'user-agent': 'curl/8.7.1' })
    await track({}, { 'user-agent': 'python-requests/2.32.3' })

    const rows = (await db.execute<any>(sql`SELECT browser, os, device, name FROM web_event`)).rows
    expect(rows).toEqual([{ browser: 'reviu', os: 'Mac OS', device: 'desktop', name: 'app_started' }])
  })
})

describe('retention', () => {
  it('deletes events older than the cutoff', async () => {
    await track({})
    await track({ url: 'https://reviu.dev/download' })
    await db.execute(sql`UPDATE web_event SET ts = now() - interval '200 days' WHERE path = '/pricing'`)

    expect(await deleteWebEventsBefore(new Date(Date.now() - 180 * 86_400_000))).toBe(1)
    const rows = (await db.execute<any>(sql`SELECT path FROM web_event`)).rows
    expect(rows).toEqual([{ path: '/download' }])
  })
})

describe('analytics API', () => {
  it('sums up visitors, visits, views, bounces and breakdowns', async () => {
    await track({})
    await track({ url: 'https://reviu.dev/download' })
    await track({ name: 'download-hero', data: { os: 'mac' } })
    await track({ url: 'https://reviu.dev/', screen: '390x844' }, { 'user-agent': SAFARI_IPHONE, 'x-forwarded-for': '198.51.100.2' })

    const overview = await get(`/api/traffic/sites/${SITE_ID}/overview?${range()}`)
    expect(overview.body.summary).toMatchObject({ visitors: 2, visits: 2, pageviews: 3, events: 1, bounceRate: 0.5 })
    expect(overview.body.unit).toBe('hour')
    expect(overview.body.buckets.reduce((s: number, b: { count: number }) => s + b.count, 0)).toBe(3)
    expect(overview.body.previous).toMatchObject({ visitors: 0 })

    const pages = await get(`/api/traffic/sites/${SITE_ID}/breakdown?${range()}&dimension=path`)
    expect(pages.body.map((p: { value: string }) => p.value).sort()).toEqual(['/', '/download', '/pricing'])
    const devices = await get(`/api/traffic/sites/${SITE_ID}/breakdown?${range()}&dimension=device`)
    expect(devices.body).toEqual(expect.arrayContaining([{ value: 'desktop', visitors: 1, count: 3 }, { value: 'mobile', visitors: 1, count: 1 }]))

    const events = await get(`/api/traffic/sites/${SITE_ID}/events?${range()}`)
    expect(events.body.events).toEqual([{ value: 'download-hero', visitors: 1, count: 1 }])
    const props = await get(`/api/traffic/sites/${SITE_ID}/properties?${range()}&event=download-hero`)
    expect(props.body).toMatchObject([{ value: 'os', count: 1 }])
    const values = await get(`/api/traffic/sites/${SITE_ID}/properties?${range()}&event=download-hero&property=os`)
    expect(values.body).toEqual([{ value: 'mac', count: 1, visitors: 1 }])
  })

  it('keeps the dashboard behind a session', async () => {
    expect((await app.request(`/api/traffic/sites`)).status).toBe(401)
  })
})
