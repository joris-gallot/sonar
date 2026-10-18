import { Buffer } from 'node:buffer'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { env } from '../lib/env.ts'
import { logger } from '../lib/logger.ts'
import { parseBatch } from '../logs/normalize.ts'
import { parseMetric, ScrapeAssembler } from '../metrics/scrape.ts'
import { insertScrapes } from '../metrics/store.ts'
import { createBearerAuth } from './tokens.ts'

const gunzipAsync = promisify(gunzip)

const MAX_BODY_BYTES = 10 * 1024 * 1024
const MAX_DECOMPRESSED_BYTES = 20 * 1024 * 1024
// A scrape split across two batches gets this long for its second half.
const SETTLE_MS = 15_000

// Same tokens as the logs: one per VPS, its name is the host.
const authenticate = createBearerAuth(env.LOG_INGEST_TOKENS)

export const assembler = new ScrapeAssembler(SETTLE_MS)

/** Stores the scrapes that are complete; also run on a timer, for the last scrape before Vector goes quiet. */
export async function flushScrapes(now = Date.now()): Promise<void> {
  await insertScrapes(assembler.take(now))
}

export const metricIngest = new Hono()

metricIngest.post(
  '/metrics',
  bodyLimit({ maxSize: MAX_BODY_BYTES, onError: c => c.json({ error: 'payload too large' }, 413) }),
  async (c) => {
    const host = authenticate(c.req.header('authorization'))
    if (!host)
      return c.json({ error: 'unauthorized' }, 401)

    let raw: unknown[]
    try {
      const body = Buffer.from(await c.req.arrayBuffer())
      const encoding = c.req.header('content-encoding')
      if (encoding && encoding !== 'gzip' && encoding !== 'identity')
        return c.json({ error: `unsupported content-encoding ${encoding}` }, 415)
      const text = encoding === 'gzip' ? (await gunzipAsync(body, { maxOutputLength: MAX_DECOMPRESSED_BYTES })).toString('utf8') : body.toString('utf8')
      raw = parseBatch(text)
    }
    catch (err) {
      if (err instanceof RangeError)
        return c.json({ error: 'payload too large' }, 413)
      return c.json({ error: 'invalid payload' }, 400)
    }

    const metrics = raw.flatMap(event => parseMetric(event) ?? [])
    assembler.add(host, metrics)
    await flushScrapes()
    const rejected = raw.length - metrics.length
    if (rejected > 0)
      logger.warn({ host, rejected }, 'dropped invalid metric events')
    return c.json({ accepted: metrics.length, rejected })
  },
)
