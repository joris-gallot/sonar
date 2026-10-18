import type { LogInput } from './store.ts'
import { z } from 'zod'
import { stripNul } from '../lib/json.ts'
import { LOG_LEVELS } from './store.ts'

// Event shape of Vector's `docker_logs` source, forwarded as-is by the http sink.
const vectorEventSchema = z.looseObject({
  message: z.string(),
  timestamp: z.string().optional(),
  container_name: z.string().optional(),
  container_id: z.string().optional(),
  image: z.string().optional(),
  stream: z.string().optional(),
  label: z.record(z.string(), z.string()).optional(),
})

const MAX_MSG_LENGTH = 64 * 1024
// Accepted clock skew for timestamps ahead of the server.
const MAX_FUTURE_MS = 5 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

const LEVEL_NAMES: Record<string, number> = {
  trace: LOG_LEVELS.trace,
  debug: LOG_LEVELS.debug,
  info: LOG_LEVELS.info,
  notice: LOG_LEVELS.info,
  warn: LOG_LEVELS.warn,
  warning: LOG_LEVELS.warn,
  error: LOG_LEVELS.error,
  err: LOG_LEVELS.error,
  fatal: LOG_LEVELS.fatal,
  crit: LOG_LEVELS.fatal,
  critical: LOG_LEVELS.fatal,
  panic: LOG_LEVELS.fatal,
  alert: LOG_LEVELS.fatal,
  emerg: LOG_LEVELS.fatal,
}

// Fields promoted to columns or pure noise (pino's pid/hostname/v), not kept in attrs.
const CONSUMED_FIELDS = new Set(['level', 'msg', 'message', 'time', 'timestamp', 'pid', 'hostname', 'v', 'requestId', 'reqId', 'request_id'])

// Plain-text lines: `level=warn`, `[error]` in any case, or an uppercase `ERROR` token.
const TEXT_LEVEL_TAGGED = /(?:level=|\[)(trace|debug|info|notice|warn(?:ing)?|error|err|fatal|crit(?:ical)?|panic)\b/i
const TEXT_LEVEL_UPPERCASE = /\b(TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|FATAL|CRIT(?:ICAL)?|PANIC)\b/
const TEXT_LEVEL_SCAN_LENGTH = 100

function parseLevel(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value))
    return value
  if (typeof value === 'string')
    return LEVEL_NAMES[value.toLowerCase()]
  return undefined
}

function textLevel(line: string): number {
  const head = line.slice(0, TEXT_LEVEL_SCAN_LENGTH)
  const match = TEXT_LEVEL_TAGGED.exec(head) ?? TEXT_LEVEL_UPPERCASE.exec(head)
  return (match?.[1] && LEVEL_NAMES[match[1].toLowerCase()]) || LOG_LEVELS.info
}

function parseDate(value: unknown): Date | undefined {
  if (typeof value !== 'number' && typeof value !== 'string')
    return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

function asText(value: unknown): string | undefined {
  if (typeof value === 'string')
    return value
  if (typeof value === 'number')
    return String(value)
  return undefined
}

function parseJsonObject(line: string): Record<string, unknown> | undefined {
  if (!line.startsWith('{'))
    return undefined
  try {
    const parsed: unknown = JSON.parse(line)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined
  }
  catch {
    return undefined
  }
}

function resolveService(event: z.infer<typeof vectorEventSchema>): string {
  const labels = event.label ?? {}
  const composeProject = labels['com.docker.compose.project']
  const composeService = labels['com.docker.compose.service']
  return labels['sonar.service']
    ?? labels['com.docker.swarm.service.name']
    ?? (composeProject && composeService ? `${composeProject}-${composeService}` : undefined)
    ?? event.container_name?.replace(/^\//, '')
    ?? 'unknown'
}

// Partitions only exist from yesterday (UTC) on, and far-future timestamps are clock bugs:
// both fall back to the reception time, keeping the original value for debugging.
function clampTimestamp(ts: Date, receivedAt: Date): Date | undefined {
  const earliest = Date.UTC(receivedAt.getUTCFullYear(), receivedAt.getUTCMonth(), receivedAt.getUTCDate()) - DAY_MS
  const latest = receivedAt.getTime() + MAX_FUTURE_MS
  return ts.getTime() >= earliest && ts.getTime() <= latest ? ts : undefined
}

/** The container a docker_logs event came from, with the service its logs are filed under. */
export function containerOf(raw: unknown): { containerId: string, name: string, service: string } | undefined {
  const parsed = vectorEventSchema.safeParse(raw)
  const event = parsed.success ? parsed.data : undefined
  if (!event?.container_id)
    return undefined
  return { containerId: event.container_id, name: event.container_name?.replace(/^\//, '') ?? event.container_id.slice(0, 12), service: stripNul(resolveService(event)) }
}

/** Returns null for events that are not valid docker_logs events or carry an empty line. */
export function normalizeVectorEvent(raw: unknown, host: string, receivedAt: Date): LogInput | null {
  const parsed = vectorEventSchema.safeParse(raw)
  if (!parsed.success)
    return null
  const event = parsed.data

  const line = stripNul(event.message).trim()
  if (!line)
    return null

  const json = parseJsonObject(line)
  const attrs: Record<string, unknown> = {}
  let level: number
  let msg: string
  let requestId: string | null = null
  let ts = parseDate(event.timestamp)

  if (json) {
    level = parseLevel(json.level) ?? LOG_LEVELS.info
    msg = asText(json.msg) ?? asText(json.message) ?? ''
    requestId = asText(json.requestId) ?? asText(json.reqId) ?? asText(json.request_id) ?? null
    ts = parseDate(json.time) ?? parseDate(json.timestamp) ?? ts
    for (const [key, value] of Object.entries(json)) {
      if (!CONSUMED_FIELDS.has(key))
        attrs[key] = value
    }
  }
  else {
    level = textLevel(line)
    msg = line
  }

  const clamped = ts && clampTimestamp(ts, receivedAt)
  if (ts && !clamped)
    attrs.originalTimestamp = ts.toISOString()

  attrs.docker = { container: event.container_name?.replace(/^\//, ''), image: event.image, stream: event.stream }

  return {
    ts: clamped ?? receivedAt,
    host,
    service: stripNul(resolveService(event)),
    level,
    msg: msg.length > MAX_MSG_LENGTH ? `${msg.slice(0, MAX_MSG_LENGTH)}…` : msg,
    requestId,
    attrs: stripNul(attrs),
  }
}

/** Vector sends a JSON array or newline-delimited JSON depending on the sink framing. */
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
