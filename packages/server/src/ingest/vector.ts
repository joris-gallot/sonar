import type { Context } from 'hono'
import { Buffer } from 'node:buffer'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { bodyLimit } from 'hono/body-limit'
import { env } from '../lib/env.ts'
import { createBearerAuth } from './tokens.ts'

const gunzipAsync = promisify(gunzip)

// Vector caps an uncompressed batch at 10 MB by default; leave headroom on both sides.
const MAX_BODY_BYTES = 10 * 1024 * 1024
const MAX_DECOMPRESSED_BYTES = 20 * 1024 * 1024

/** What Vector's http sinks post: one token per VPS (`LOG_INGEST_TOKENS`), whose name is the host. */
export const authenticateHost = createBearerAuth(env.LOG_INGEST_TOKENS)

export const limitVectorBody = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: c => c.json({ error: 'payload too large' }, 413) })

/** A JSON array or NDJSON. */
export function parseBatch(body: string): unknown[] {
  const trimmed = body.trim()
  if (!trimmed)
    return []
  if (trimmed.startsWith('[')) {
    const parsed: unknown = JSON.parse(trimmed)
    if (!Array.isArray(parsed))
      throw new SyntaxError('Expected a JSON array')
    return parsed
  }
  return trimmed.split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as unknown)
}

/** The batch's events, gunzipped when needed, or the error response to send. */
export async function readVectorBatch(c: Context): Promise<{ events: unknown[] } | { error: Response }> {
  const encoding = c.req.header('content-encoding')
  if (encoding && encoding !== 'gzip' && encoding !== 'identity')
    return { error: c.json({ error: `unsupported content-encoding ${encoding}` }, 415) }
  try {
    const raw = Buffer.from(await c.req.arrayBuffer())
    const text = encoding === 'gzip' ? (await gunzipAsync(raw, { maxOutputLength: MAX_DECOMPRESSED_BYTES })).toString('utf8') : raw.toString('utf8')
    return { events: parseBatch(text) }
  }
  catch (err) {
    if (err instanceof RangeError)
      return { error: c.json({ error: 'payload too large' }, 413) }
    return { error: c.json({ error: 'invalid payload' }, 400) }
  }
}
