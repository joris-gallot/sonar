import type { LogCursor, LogFilters } from '../logs/store.ts'
import { Hono } from 'hono'
import { z } from 'zod'
import { logStore } from '../logs/index.ts'
import { validQuery } from './validate.ts'

const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000
const TARGET_BUCKETS = 80
// "Nice" bucket widths, so bars line up with round times.
const BUCKET_STEPS_MS = [1, 5, 10, 30, 60, 300, 600, 900, 1800, 3600, 10800, 21600, 43200, 86400].map(s => s * 1000)

const repeated = z.union([z.string(), z.array(z.string())]).transform(v => (Array.isArray(v) ? v : [v]).filter(Boolean)).optional()

const filtersSchema = z.object({
  from: z.iso.datetime({ offset: true }).transform(v => new Date(v)),
  to: z.iso.datetime({ offset: true }).transform(v => new Date(v)),
  service: repeated,
  host: repeated,
  minLevel: z.coerce.number().int().optional(),
  search: z.string().trim().optional(),
  requestId: z.string().trim().optional(),
}).refine(q => q.from < q.to && q.to.getTime() - q.from.getTime() <= MAX_RANGE_MS, {
  message: '`from` must be before `to`, at most 31 days apart',
})

const listSchema = filtersSchema.and(z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  cursor: z.string().regex(/^\d+-\d+$/).optional(),
}))

const facetsSchema = z.object({
  from: z.iso.datetime({ offset: true }).transform(v => new Date(v)),
  to: z.iso.datetime({ offset: true }).transform(v => new Date(v)),
})

function toFilters(q: z.infer<typeof filtersSchema>): LogFilters {
  return {
    from: q.from,
    to: q.to,
    services: q.service,
    hosts: q.host,
    minLevel: q.minLevel,
    search: q.search || undefined,
    requestId: q.requestId || undefined,
  }
}

const encodeCursor = (cursor: LogCursor): string => `${cursor.ts.getTime()}-${cursor.id}`

function decodeCursor(value: string): LogCursor {
  const [ts, id] = value.split('-').map(Number)
  return { ts: new Date(ts!), id: id! }
}

export function bucketSize(from: Date, to: Date): number {
  const ideal = (to.getTime() - from.getTime()) / TARGET_BUCKETS
  return BUCKET_STEPS_MS.find(step => step >= ideal) ?? BUCKET_STEPS_MS.at(-1)!
}

export const logsApi = new Hono()
  .get('/', validQuery(listSchema), async (c) => {
    const q = c.req.valid('query')
    const page = await logStore.query({
      ...toFilters(q),
      limit: q.limit,
      cursor: q.cursor ? decodeCursor(q.cursor) : undefined,
    })
    return c.json({
      entries: page.entries,
      nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
    }, 200)
  })
  .get('/histogram', validQuery(filtersSchema), async (c) => {
    const filters = toFilters(c.req.valid('query'))
    const bucketMs = bucketSize(filters.from, filters.to)
    return c.json({ bucketMs, buckets: await logStore.histogram(filters, bucketMs) }, 200)
  })
  .get('/facets', validQuery(facetsSchema), async (c) => {
    const { from, to } = c.req.valid('query')
    return c.json(await logStore.facets(from, to), 200)
  })
