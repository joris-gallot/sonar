import type { Context } from 'hono'
import { readFileSync } from 'node:fs'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cleanProperties, parseClient, parseReferrer, splitUrl, trackSchema } from '../analytics/normalize.ts'
import { findSite, recordWebEvent } from '../analytics/store.ts'
import { visitorId } from '../analytics/visitor.ts'
import { env } from '../lib/env.ts'

const TRACKER = readFileSync(new URL('../analytics/tracker.js', import.meta.url), 'utf8')
const MAX_BODY_BYTES = 16 * 1024
// Per client IP and minute: a page sends a pageview and a few events, not hundreds.
const MAX_PER_MINUTE = 120

function clientIp(c: Context): string {
  const header = env.CLIENT_IP_HEADER ? c.req.header(env.CLIENT_IP_HEADER) : undefined
  return header ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? ''
}

const windows = new Map<string, { start: number, count: number }>()

function overLimit(ip: string, now: number): boolean {
  let window = windows.get(ip)
  if (!window || now - window.start >= 60_000) {
    // Expired windows go as new ones come in, so the map stays bounded by the clients of the last minute.
    if (windows.size > 10_000)
      windows.clear()
    window = { start: now, count: 0 }
    windows.set(ip, window)
  }
  window.count++
  return window.count > MAX_PER_MINUTE
}

/**
 * The website tracker and its ingest. Public and cookieless: `/script.js` is what sites embed,
 * `POST /ingest/events` takes pageviews and custom events (sent as text/plain, so without a CORS preflight).
 */
export const analyticsIngest = new Hono()
  .get('/script.js', c => c.body(TRACKER, 200, {
    'Content-Type': 'text/javascript; charset=utf-8',
    'Cache-Control': 'public, max-age=3600',
  }))
  .post('/ingest/events', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: c => c.json({ error: 'payload too large' }, 413) }), async (c) => {
    c.header('Access-Control-Allow-Origin', '*')
    const now = new Date()
    const ip = clientIp(c)
    if (overLimit(ip, now.getTime()))
      return c.json({ error: 'rate limit exceeded' }, 429)

    let body: unknown
    try {
      body = JSON.parse(await c.req.text())
    }
    catch {
      return c.json({ error: 'invalid JSON' }, 400)
    }
    const parsed = trackSchema.safeParse(body)
    if (!parsed.success)
      return c.json({ error: 'invalid payload' }, 400)
    // Identities aren't stored: visitors stay anonymous.
    if (parsed.data.type === 'identify')
      return c.json({}, 200)

    const payload = parsed.data.payload
    const siteRow = await findSite(payload.website)
    if (!siteRow)
      return c.json({ error: `unknown site ${payload.website}` }, 404)
    if (siteRow.domains.length && !siteRow.domains.includes(payload.hostname ?? ''))
      return c.json({ error: `hostname ${payload.hostname ?? '(none)'} not allowed for ${siteRow.name}` }, 403)

    const userAgent = c.req.header('user-agent') ?? ''
    const client = parseClient(userAgent, payload.screen)
    // Bots are answered like anyone, just not counted.
    if (!client)
      return c.json({}, 200)

    const country = c.req.header('cf-ipcountry')
    await recordWebEvent({
      siteId: siteRow.id,
      ts: now,
      name: payload.name || null,
      visitorId: await visitorId(siteRow.id, ip, userAgent, now),
      hostname: payload.hostname || null,
      ...splitUrl(payload.url),
      title: payload.title || null,
      ...(({ domain, path }) => ({ referrerDomain: domain, referrerPath: path }))(parseReferrer(payload.referrer, payload.hostname)),
      ...client,
      country: country && /^[A-Z]{2}$/.test(country) && country !== 'XX' && country !== 'T1' ? country : null,
      language: payload.language || null,
      screen: payload.screen || null,
      data: payload.name ? cleanProperties(payload.data) : null,
    })
    return c.json({}, 200)
  })
