import type { errorEvent } from '../db/schemas/index.ts'

export type NewErrorEvent = Omit<typeof errorEvent.$inferInsert, 'id' | 'receivedAt' | 'issueId'>

const LEVELS = new Set(['fatal', 'error', 'warning', 'info', 'debug'])
const TITLE_MAX_CHARS = 300
// Clock skew accepted for timestamps ahead of the server; older events keep their own time.
const MAX_FUTURE_MS = 5 * 60 * 1000
// Tag keys the apps may use to carry the request id their logs have.
const REQUEST_ID_TAGS = ['requestId', 'request_id', 'request.id', 'x-request-id']

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined

function singleLine(value: string, max: number): string {
  const line = value.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** Sentry sends tags as an object or as [key, value] pairs. */
function normalizeTags(tags: unknown): Record<string, string> {
  const entries = Array.isArray(tags) ? tags.filter(Array.isArray) : isObject(tags) ? Object.entries(tags) : []
  const out: Record<string, string> = {}
  for (const [key, value] of entries) {
    if (typeof key === 'string' && value !== null && value !== undefined)
      out[key] = String(value)
  }
  return out
}

function exceptions(event: Json): Json[] {
  const exception = event.exception
  const values = isObject(exception) ? exception.values : exception
  return Array.isArray(values) ? values.filter(isObject) : []
}

function frames(exception: Json): Json[] {
  const stacktrace = exception.stacktrace
  return isObject(stacktrace) && Array.isArray(stacktrace.frames) ? stacktrace.frames.filter(isObject) : []
}

function messageOf(event: Json): string | undefined {
  const message = event.message
  if (typeof message === 'string')
    return text(message)
  if (isObject(message))
    return text(message.formatted) ?? text(message.message)
  const logentry = event.logentry
  return isObject(logentry) ? text(logentry.formatted) ?? text(logentry.message) : undefined
}

/** Where it broke: the innermost in-app frame (frames run from caller to callee). */
function culpritOf(event: Json, main: Json | undefined): string | undefined {
  const explicit = text(event.culprit)
  if (explicit)
    return explicit
  const all = main ? frames(main) : []
  const frame = all.findLast(f => f.in_app === true) ?? all.at(-1)
  if (!frame)
    return undefined
  const where = text(frame.module) ?? text(frame.filename) ?? text(frame.abs_path)
  const line = typeof frame.lineno === 'number' ? `:${frame.lineno}` : ''
  // SDKs send `?` or `<anonymous>` for unnamed functions: no name worth showing.
  const fn = text(frame.function)?.replace(/^(?:\?|<anonymous>)$/, '') || undefined
  const place = where && `${where}${line}`
  if (fn && place)
    return `${fn} (${place})`
  return fn ?? place
}

function timestampOf(value: unknown, receivedAt: Date): Date {
  const date = typeof value === 'number' ? new Date(value * 1000) : typeof value === 'string' ? new Date(value) : undefined
  if (!date || Number.isNaN(date.getTime()) || date.getTime() > receivedAt.getTime() + MAX_FUTURE_MS)
    return receivedAt
  return date
}

/** Columns of a Sentry error event, the full payload kept as sent. */
export function normalizeEvent(event: Json, projectId: number, fallbackEventId: string | undefined, receivedAt: Date): NewErrorEvent | null {
  const eventId = (text(event.event_id) ?? fallbackEventId)?.replaceAll('-', '').toLowerCase()
  if (!eventId)
    return null

  const all = exceptions(event)
  // The last exception is the one raised; earlier ones are its causes.
  const main = all.at(-1)
  const exceptionTitle = main && [text(main.type), text(main.value)].filter(Boolean).join(': ')
  const title = exceptionTitle || messageOf(event) || '<no message>'
  const tags = normalizeTags(event.tags)
  const contexts = isObject(event.contexts) ? event.contexts : {}
  const trace = isObject(contexts.trace) ? contexts.trace : {}
  const level = text(event.level)?.toLowerCase()

  return {
    projectId,
    eventId,
    ts: timestampOf(event.timestamp, receivedAt),
    level: level && LEVELS.has(level) ? level : 'error',
    title: singleLine(title, TITLE_MAX_CHARS),
    culprit: culpritOf(event, main) ?? null,
    platform: text(event.platform) ?? null,
    release: text(event.release) ?? null,
    environment: text(event.environment) ?? null,
    transaction: text(event.transaction) ?? null,
    requestId: REQUEST_ID_TAGS.map(key => tags[key]).find(Boolean) ?? null,
    traceId: text(trace.trace_id) ?? null,
    tags,
    payload: event,
  }
}
