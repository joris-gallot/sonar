import type { Context } from 'hono'
import type { NewErrorEvent } from '../errors/normalize.ts'
import { Buffer } from 'node:buffer'
import { timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { brotliDecompress, gunzip, inflate } from 'node:zlib'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { EnvelopeError, parseEnvelope } from '../errors/envelope.ts'
import { normalizeEvent } from '../errors/normalize.ts'
import { issueMessage, notifyIssue } from '../errors/notify.ts'
import { symbolicate } from '../errors/sourcemaps.ts'
import { findProject, recordEvent } from '../errors/store.ts'
import { logger } from '../lib/logger.ts'

// Error events are capped at 1 MiB each by Sentry; attachments (which we drop) can be bigger.
const MAX_BODY_BYTES = 20 * 1024 * 1024
const MAX_DECOMPRESSED_BYTES = 50 * 1024 * 1024
// Per project and minute: an error loop in an app must not fill the database.
const MAX_EVENTS_PER_MINUTE = 120
const MINUTE_MS = 60_000

const decompressors: Record<string, (body: Buffer, options: { maxOutputLength: number }) => Promise<Buffer>> = {
  gzip: promisify(gunzip),
  deflate: promisify(inflate),
  br: promisify(brotliDecompress),
}

class IngestError extends Error {
  readonly status: 400 | 401 | 403 | 413 | 415

  constructor(status: IngestError['status'], message: string) {
    super(message)
    this.status = status
  }
}

async function readBody(c: Context): Promise<Buffer> {
  const raw = Buffer.from(await c.req.arrayBuffer())
  const encoding = c.req.header('content-encoding')?.trim().toLowerCase()
  if (!encoding || encoding === 'identity')
    return raw
  const decompress = decompressors[encoding]
  if (!decompress)
    throw new IngestError(415, `unsupported content-encoding ${encoding}`)
  try {
    return await decompress(raw, { maxOutputLength: MAX_DECOMPRESSED_BYTES })
  }
  catch (err) {
    throw err instanceof RangeError ? new IngestError(413, 'payload too large') : new IngestError(400, 'invalid compressed body')
  }
}

/** The public key, from the X-Sentry-Auth header, the query string (browser SDKs) or the envelope's DSN. */
function keyOf(c: Context, envelopeDsn?: unknown): string | undefined {
  const header = c.req.header('x-sentry-auth')?.match(/sentry_key=([^,\s]+)/)?.[1]
  if (header)
    return header
  const query = c.req.query('sentry_key')
  if (query)
    return query
  if (typeof envelopeDsn === 'string') {
    try {
      return new URL(envelopeDsn).username || undefined
    }
    catch {}
  }
  return undefined
}

async function authenticate(c: Context, projectId: string, envelopeDsn?: unknown) {
  const key = keyOf(c, envelopeDsn)
  if (!key)
    throw new IngestError(403, 'missing authentication')
  const project = await findProject(Number(projectId))
  const expected = Buffer.from(project?.publicKey ?? '')
  const given = Buffer.from(key)
  if (!project || expected.length !== given.length || !timingSafeEqual(expected, given))
    throw new IngestError(401, 'invalid DSN')
  return project
}

// Fixed one-minute window per project, in memory (single instance).
const windows = new Map<number, { start: number, count: number }>()

function overQuota(projectId: number, events: number, now: number): number | undefined {
  let window = windows.get(projectId)
  if (!window || now - window.start >= MINUTE_MS) {
    window = { start: now, count: 0 }
    windows.set(projectId, window)
  }
  if (window.count + events > MAX_EVENTS_PER_MINUTE)
    return Math.ceil((window.start + MINUTE_MS - now) / 1000)
  window.count += events
  return undefined
}

function parseJson(payload: Buffer): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(payload.toString('utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
  }
  catch {
    return undefined
  }
}

async function store(c: Context, projectId: number, projectName: string, events: NewErrorEvent[], responseId: string | undefined) {
  if (events.length) {
    const retryAfter = overQuota(projectId, events.length, Date.now())
    if (retryAfter !== undefined) {
      c.header('Retry-After', String(retryAfter))
      c.header('X-Sentry-Rate-Limits', `${retryAfter}:error;default:project`)
      return c.json({ detail: 'event rate limit exceeded' }, 429)
    }
    for (const event of events) {
      const recorded = await recordEvent(event)
      // New issues and regressions notify; repeats and ignored issues stay quiet.
      if (recorded && recorded.outcome !== 'repeat' && recorded.issue.status === 'unresolved')
        notifyIssue(issueMessage(projectName, recorded.issue, recorded.outcome, event))
    }
  }
  return c.json({ id: responseId ?? null }, 200)
}

function fail(c: Context, err: unknown) {
  if (err instanceof IngestError) {
    c.header('X-Sentry-Error', err.message)
    return c.json({ detail: err.message }, err.status)
  }
  if (err instanceof EnvelopeError) {
    c.header('X-Sentry-Error', err.message)
    return c.json({ detail: err.message }, 400)
  }
  throw err
}

/**
 * Sentry's ingest protocol, so apps keep their Sentry SDKs with a sonar DSN. Error events are stored;
 * everything else an SDK sends (transactions, sessions, client reports, replays, attachments) is accepted and dropped.
 */
export const sentryIngest = new Hono()
  // Browser SDKs post cross-origin (as text/plain, so without a preflight) and read the rate-limit headers.
  .use('/:projectId{[0-9]+}/*', async (c, next) => {
    await next()
    c.header('Access-Control-Allow-Origin', '*')
    c.header('Access-Control-Expose-Headers', 'X-Sentry-Error, X-Sentry-Rate-Limits, Retry-After')
  })
  .options('/:projectId{[0-9]+}/*', (c) => {
    c.header('Access-Control-Allow-Methods', 'POST, OPTIONS')
    c.header('Access-Control-Allow-Headers', 'Content-Type, Content-Encoding, X-Sentry-Auth')
    c.header('Access-Control-Max-Age', '86400')
    return c.body(null, 204)
  })
  .post('/:projectId{[0-9]+}/envelope/', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: c => c.json({ detail: 'payload too large' }, 413) }), async (c) => {
    try {
      const envelope = parseEnvelope(await readBody(c))
      const project = await authenticate(c, c.req.param('projectId'), envelope.headers.dsn)
      const receivedAt = new Date()
      const envelopeEventId = typeof envelope.headers.event_id === 'string' ? envelope.headers.event_id : undefined
      const events: NewErrorEvent[] = []
      for (const item of envelope.items) {
        if (item.type !== 'event')
          continue
        const event = parseJson(item.payload)
        // Before normalizing: the title, culprit and grouping read the original frames.
        if (event)
          await symbolicate(event)
        const row = event && normalizeEvent(event, project.id, envelopeEventId, receivedAt)
        if (row)
          events.push(row)
        else
          logger.warn({ projectId: project.id }, 'dropped an unreadable error event')
      }
      return await store(c, project.id, project.name, events, envelopeEventId ?? events[0]?.eventId)
    }
    catch (err) {
      return fail(c, err)
    }
  })
  // The protocol before envelopes: one JSON event per request. Older SDKs still use it.
  .post('/:projectId{[0-9]+}/store/', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: c => c.json({ detail: 'payload too large' }, 413) }), async (c) => {
    try {
      const event = parseJson(await readBody(c))
      if (!event)
        throw new IngestError(400, 'invalid event')
      const project = await authenticate(c, c.req.param('projectId'))
      await symbolicate(event)
      const row = normalizeEvent(event, project.id, undefined, new Date())
      if (!row)
        throw new IngestError(400, 'event without an id')
      return await store(c, project.id, project.name, [row], row.eventId)
    }
    catch (err) {
      return fail(c, err)
    }
  })
