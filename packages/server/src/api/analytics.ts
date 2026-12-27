import { Hono } from 'hono'
import { z } from 'zod'
import { breakdown, createSite, deleteSite, DIMENSIONS, eventProperties, listSites, series, summary, updateSite } from '../analytics/store.ts'
import { validJson, validQuery } from './validate.ts'

const MAX_RANGE_MS = 400 * 24 * 60 * 60 * 1000
const HOURLY_UP_TO_MS = 2 * 24 * 60 * 60 * 1000

const siteSchema = z.object({
  name: z.string().trim().min(1).max(100),
  // Hostnames allowed to send for the site (www.example.com, example.com); none = any.
  domains: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+$/, 'Use hostnames like example.com')).max(20).default([]),
})

const rangeSchema = z.object({
  from: z.iso.datetime({ offset: true }).transform(v => new Date(v)),
  to: z.iso.datetime({ offset: true }).transform(v => new Date(v)),
  tz: z.string().max(64).refine((tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz }).format()
      return true
    }
    catch {
      return false
    }
  }, 'Unknown time zone').default('UTC'),
}).refine(q => q.from < q.to && q.to.getTime() - q.from.getTime() <= MAX_RANGE_MS, { message: '`from` must be before `to`, at most 400 days apart' })

const siteId = z.uuid()

function isUniqueViolation(err: unknown): boolean {
  return (err as { cause?: { code?: string } }).cause?.code === '23505'
}

/** The period just before, as long: what the metrics are compared with. */
function previousOf(from: Date, to: Date) {
  const span = to.getTime() - from.getTime()
  return { from: new Date(from.getTime() - span), to: from }
}

export const analyticsApi = new Hono()
  .get('/sites', async c => c.json(await listSites(), 200))
  .post('/sites', validJson(siteSchema.extend({ id: z.uuid().optional() })), async (c) => {
    try {
      return c.json(await createSite(c.req.valid('json')), 201)
    }
    catch (err) {
      if (isUniqueViolation(err))
        return c.json({ error: 'A site with this name or id already exists.' }, 409)
      throw err
    }
  })
  .put('/sites/:id', validJson(siteSchema), async (c) => {
    const id = siteId.safeParse(c.req.param('id'))
    try {
      const row = id.success && await updateSite(id.data, c.req.valid('json'))
      if (!row)
        return c.json({ error: 'Not found' }, 404)
      return c.json(row, 200)
    }
    catch (err) {
      if (isUniqueViolation(err))
        return c.json({ error: 'A site with this name already exists.' }, 409)
      throw err
    }
  })
  .delete('/sites/:id', async (c) => {
    const id = siteId.safeParse(c.req.param('id'))
    if (!id.success || !await deleteSite(id.data))
      return c.json({ error: 'Not found' }, 404)
    return c.json({ ok: true }, 200)
  })
  .get('/sites/:id/overview', validQuery(rangeSchema), async (c) => {
    const id = siteId.safeParse(c.req.param('id'))
    if (!id.success)
      return c.json({ error: 'Not found' }, 404)
    const { from, to, tz } = c.req.valid('query')
    const unit = to.getTime() - from.getTime() <= HOURLY_UP_TO_MS ? 'hour' : 'day'
    const [current, previous, buckets] = await Promise.all([
      summary({ siteId: id.data, from, to }),
      summary({ siteId: id.data, ...previousOf(from, to) }),
      series({ siteId: id.data, from, to }, unit, tz, 'pageviews'),
    ])
    return c.json({ summary: current, previous, unit, buckets }, 200)
  })
  .get('/sites/:id/events', validQuery(rangeSchema), async (c) => {
    const id = siteId.safeParse(c.req.param('id'))
    if (!id.success)
      return c.json({ error: 'Not found' }, 404)
    const { from, to, tz } = c.req.valid('query')
    const unit = to.getTime() - from.getTime() <= HOURLY_UP_TO_MS ? 'hour' : 'day'
    const range = { siteId: id.data, from, to }
    const [buckets, events] = await Promise.all([series(range, unit, tz, 'events'), breakdown(range, 'event', 100)])
    return c.json({ unit, buckets, events }, 200)
  })
  .get('/sites/:id/breakdown', validQuery(rangeSchema.and(z.object({
    dimension: z.enum(Object.keys(DIMENSIONS) as [keyof typeof DIMENSIONS, ...(keyof typeof DIMENSIONS)[]]),
    limit: z.coerce.number().int().min(1).max(100).default(10),
  }))), async (c) => {
    const id = siteId.safeParse(c.req.param('id'))
    if (!id.success)
      return c.json({ error: 'Not found' }, 404)
    const { from, to, dimension, limit } = c.req.valid('query')
    return c.json(await breakdown({ siteId: id.data, from, to }, dimension, limit), 200)
  })
  .get('/sites/:id/properties', validQuery(rangeSchema.and(z.object({
    event: z.string().min(1).max(50),
    property: z.string().min(1).max(50).optional(),
  }))), async (c) => {
    const id = siteId.safeParse(c.req.param('id'))
    if (!id.success)
      return c.json({ error: 'Not found' }, 404)
    const { from, to, event, property } = c.req.valid('query')
    return c.json(await eventProperties({ siteId: id.data, from, to }, event, property, 50), 200)
  })
