import type { LiveFilters } from '../logs/live.ts'
import type { LogCursor, LogFilters } from '../logs/store.ts'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { logStore } from '../logs/index.ts'
import { logBus, matchesFilters } from '../logs/live.ts'
import { validQuery } from './validate.ts'

const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000
const TARGET_BUCKETS = 80
// "Nice" bucket widths, so bars line up with round times.
const BUCKET_STEPS_MS = [1, 5, 10, 30, 60, 300, 600, 900, 1800, 3600, 10800, 21600, 43200, 86400].map(s => s * 1000)

const HEARTBEAT_MS = 15_000

const repeated = z.union([z.string(), z.array(z.string())]).transform(v => (Array.isArray(v) ? v : [v]).filter(Boolean)).optional()

const liveSchema = z.object({
  service: repeated,
  host: repeated,
  minLevel: z.coerce.number().int().optional(),
  search: z.string().trim().optional(),
  requestId: z.string().trim().optional(),
})

const filtersSchema = liveSchema.extend({
  from: z.iso.datetime({ offset: true }).transform(v => new Date(v)),
  to: z.iso.datetime({ offset: true }).transform(v => new Date(v)),
}).refine(q => q.from < q.to && q.to.getTime() - q.from.getTime() <= MAX_RANGE_MS, {
  message: '`from` must be before `to`, at most 31 days apart',
})

const listSchema = filtersSchema.and(z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  order: z.enum(['asc', 'desc']).default('desc'),
  cursor: z.string().regex(/^\d+-\d+$/).optional(),
}))

const facetsSchema = z.object({
  service: repeated,
  host: repeated,
  from: z.iso.datetime({ offset: true }).transform(v => new Date(v)),
  to: z.iso.datetime({ offset: true }).transform(v => new Date(v)),
})

function toLiveFilters(q: z.infer<typeof liveSchema>): LiveFilters {
  return {
    services: q.service,
    hosts: q.host,
    minLevel: q.minLevel,
    search: q.search || undefined,
    requestId: q.requestId || undefined,
  }
}

function toFilters(q: z.infer<typeof filtersSchema>): LogFilters {
  return { from: q.from, to: q.to, ...toLiveFilters(q) }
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
      order: q.order,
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
  // Server-sent events: `logs` carries a JSON array of new entries matching the filters.
  .get('/tail', validQuery(liveSchema), (c) => {
    const filters = toLiveFilters(c.req.valid('query'))
    return streamSSE(c, async (stream) => {
      // Serialize writes: ingest batches and heartbeats can fire concurrently.
      let writing = Promise.resolve()
      const send = (event: string, data: string): void => {
        writing = writing.then(() => stream.writeSSE({ event, data })).catch(() => {})
      }

      const unsubscribe = logBus.subscribe((entries) => {
        const matching = entries.filter(entry => matchesFilters(entry, filters))
        if (matching.length > 0)
          send('logs', JSON.stringify(matching))
      })
      send('ready', '')
      const heartbeat = setInterval(send, HEARTBEAT_MS, 'ping', '')
      // Until the client leaves or the server shuts down; returning ends the response.
      await new Promise<void>((resolve) => {
        const stop = (): void => resolve()
        logBus.closing.addEventListener('abort', stop, { once: true })
        stream.onAbort(() => {
          logBus.closing.removeEventListener('abort', stop)
          resolve()
        })
      })
      clearInterval(heartbeat)
      unsubscribe()
    })
  })
  .get('/facets', validQuery(facetsSchema), async (c) => {
    const { from, to, service, host } = c.req.valid('query')
    return c.json(await logStore.facets(from, to, { services: service, hosts: host }), 200)
  })
