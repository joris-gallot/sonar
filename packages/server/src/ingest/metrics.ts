import { Hono } from 'hono'
import { logger } from '../lib/logger.ts'
import { parseMetric, ScrapeAssembler } from '../metrics/scrape.ts'
import { insertScrapes } from '../metrics/store.ts'
import { authenticateHost, limitVectorBody, readVectorBatch } from './vector.ts'

// A scrape split across two batches gets this long for its second half.
const SETTLE_MS = 15_000

export const assembler = new ScrapeAssembler(SETTLE_MS)

/** Stores the scrapes that are complete; also run on a timer, for the last scrape before Vector goes quiet. */
export async function flushScrapes(now = Date.now()): Promise<void> {
  await insertScrapes(assembler.take(now))
}

export const metricIngest = new Hono()

metricIngest.post(
  '/metrics',
  limitVectorBody,
  async (c) => {
    const host = authenticateHost(c.req.header('authorization'))
    if (!host)
      return c.json({ error: 'unauthorized' }, 401)
    const batch = await readVectorBatch(c)
    if ('error' in batch)
      return batch.error
    const raw = batch.events

    const metrics = raw.flatMap(event => parseMetric(event) ?? [])
    assembler.add(host, metrics)
    await flushScrapes()
    const rejected = raw.length - metrics.length
    if (rejected > 0)
      logger.warn({ host, rejected }, 'dropped invalid metric events')
    return c.json({ accepted: metrics.length, rejected })
  },
)
