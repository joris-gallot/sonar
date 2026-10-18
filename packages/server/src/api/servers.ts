import { Hono } from 'hono'
import { z } from 'zod'
import { RAW_DAYS } from '../metrics/scheduler.ts'
import { COMPACT_SECONDS, containerSeries, hostSeries, latestContainers, latestHosts } from '../metrics/store.ts'
import { validQuery } from './validate.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_RANGE_MS = 400 * DAY_MS
// About this many points per chart, whatever the range.
const TARGET_POINTS = 120
const STEPS = [30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400]
// A container that sent nothing for this long has stopped: it leaves the table.
const CONTAINER_STALE_MS = 5 * 60 * 1000

const rangeSchema = z.object({
  from: z.iso.datetime({ offset: true }).transform(v => new Date(v)),
  to: z.iso.datetime({ offset: true }).transform(v => new Date(v)),
}).refine(q => q.from < q.to && q.to.getTime() - q.from.getTime() <= MAX_RANGE_MS, { message: '`from` must be before `to`, at most 400 days apart' })

/** The chart step: fine enough for the range, never finer than what is stored (5 minutes past the raw days). */
export function bucketFor(from: Date, to: Date, now = Date.now()): number {
  const floor = from.getTime() < now - RAW_DAYS * DAY_MS ? COMPACT_SECONDS : STEPS[0]!
  const wanted = (to.getTime() - from.getTime()) / 1000 / TARGET_POINTS
  return STEPS.find(step => step >= Math.max(floor, wanted)) ?? STEPS.at(-1)!
}

export const serversApi = new Hono()
  .get('/hosts', async (c) => {
    const hosts = await latestHosts()
    return c.json(hosts.map(h => ({ ...h, ts: h.ts.toISOString() })), 200)
  })
  .get('/hosts/:host', validQuery(rangeSchema), async (c) => {
    const host = c.req.param('host')
    const { from, to } = c.req.valid('query')
    const bucketSeconds = bucketFor(from, to)
    const [series, containers] = await Promise.all([hostSeries(host, from, to, bucketSeconds), latestContainers(host, CONTAINER_STALE_MS)])
    const history = await containerSeries(host, containers.map(ct => ct.containerId), from, to, bucketSeconds)
    const byContainer = new Map<string, typeof history>()
    for (const point of history) {
      const points = byContainer.get(point.containerId) ?? []
      points.push(point)
      byContainer.set(point.containerId, points)
    }
    return c.json({
      bucketSeconds,
      series,
      containers: containers
        .map(ct => ({
          containerId: ct.containerId,
          // Containers that never logged are only known by id.
          name: ct.name ?? ct.containerId.slice(0, 12),
          service: ct.service,
          ts: ct.ts.toISOString(),
          cpu: ct.cpu,
          memory: ct.memory,
          history: (byContainer.get(ct.containerId) ?? []).map(({ ts, cpu, memory }) => ({ ts, cpu, memory })),
        }))
        .sort((a, b) => (b.memory ?? 0) - (a.memory ?? 0)),
    }, 200)
  })
