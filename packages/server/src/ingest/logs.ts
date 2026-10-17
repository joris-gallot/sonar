import { Buffer } from 'node:buffer'
import { createHash, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { env } from '../lib/env.ts'
import { logger } from '../lib/logger.ts'
import { createRecentKeys, vectorEventKey } from '../logs/dedupe.ts'
import { logStore } from '../logs/index.ts'
import { logBus } from '../logs/live.ts'
import { normalizeVectorEvent, parseBatch } from '../logs/normalize.ts'

const gunzipAsync = promisify(gunzip)

// A few minutes of traffic: enough to catch Vector's re-sent lines, bounded in memory.
const recentEvents = createRecentKeys(50_000)

// Vector caps an uncompressed batch at 10 MB by default; leave headroom on both sides.
const MAX_BODY_BYTES = 10 * 1024 * 1024
const MAX_DECOMPRESSED_BYTES = 20 * 1024 * 1024

const digest = (value: string): Buffer => createHash('sha256').update(value).digest()
const tokenDigests = [...env.LOG_INGEST_TOKENS].map(([token, host]) => ({ digest: digest(token), host }))

/** Returns the host name bound to the bearer token, or undefined when it matches none. */
function authenticate(header: string | undefined): string | undefined {
  const token = header?.match(/^Bearer (.+)$/)?.[1]
  if (!token)
    return undefined
  const candidate = digest(token)
  // Compare against every token so timing doesn't reveal which one matched.
  let host: string | undefined
  for (const entry of tokenDigests) {
    if (timingSafeEqual(candidate, entry.digest))
      host = entry.host
  }
  return host
}

class UnsupportedEncodingError extends Error {}

async function readBody(body: ArrayBuffer, encoding: string | undefined): Promise<string> {
  const raw = Buffer.from(body)
  if (!encoding || encoding === 'identity')
    return raw.toString('utf8')
  if (encoding !== 'gzip')
    throw new UnsupportedEncodingError(encoding)
  return (await gunzipAsync(raw, { maxOutputLength: MAX_DECOMPRESSED_BYTES })).toString('utf8')
}

export const logIngest = new Hono()

logIngest.post(
  '/logs',
  bodyLimit({ maxSize: MAX_BODY_BYTES, onError: c => c.json({ error: 'payload too large' }, 413) }),
  async (c) => {
    const host = authenticate(c.req.header('authorization'))
    if (!host)
      return c.json({ error: 'unauthorized' }, 401)

    let events: unknown[]
    try {
      events = parseBatch(await readBody(await c.req.arrayBuffer(), c.req.header('content-encoding')))
    }
    catch (err) {
      if (err instanceof UnsupportedEncodingError)
        return c.json({ error: `unsupported content-encoding ${err.message}` }, 415)
      if (err instanceof RangeError)
        return c.json({ error: 'payload too large' }, 413)
      return c.json({ error: 'invalid payload' }, 400)
    }

    const receivedAt = new Date()
    let duplicates = 0
    const batchKeys = new Set<string>()
    const entries = events.flatMap((event) => {
      const key = vectorEventKey(event)
      if (key && (recentEvents.has(key) || batchKeys.has(key))) {
        duplicates++
        return []
      }
      if (key)
        batchKeys.add(key)
      return normalizeVectorEvent(event, host, receivedAt) ?? []
    })
    logBus.publish(await logStore.insert(entries))
    // Only once stored: a failed batch is retried by Vector and must not be taken for repeats.
    for (const key of batchKeys)
      recentEvents.add(key)

    const rejected = events.length - entries.length - duplicates
    if (rejected > 0)
      logger.warn({ host, rejected }, 'dropped invalid log events')
    return c.json({ accepted: entries.length, rejected, duplicates })
  },
)
