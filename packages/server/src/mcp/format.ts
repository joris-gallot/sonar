import type { LogEntry } from './client.ts'

export const LOG_LEVELS = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 } as const
export type LevelName = keyof typeof LOG_LEVELS

const levelNames = new Map<number, string>(Object.entries(LOG_LEVELS).map(([name, value]) => [value, name]))
const DURATION = /^(\d+)\s*([mhd])$/
const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 }
// Keeps one noisy line (a dumped payload, a long stack) from filling the agent's context.
const MAX_MSG_CHARS = 2000
const MAX_ATTRS_CHARS = 2000
// Explorer window around a linked line: its service nearby, or its whole request.
const AROUND_MS = 60_000
const REQUEST_AROUND_MS = 15 * 60_000

export function levelName(level: number): string {
  return levelNames.get(level) ?? String(level)
}

/** Range ending now for "15m", "6h", "7d"; explicit ISO bounds win. */
export function resolveRange(input: { since?: string, from?: string, to?: string }, defaultSince: string, now = Date.now()): { from: Date, to: Date } {
  const to = input.to ? new Date(input.to) : new Date(now)
  if (input.from)
    return { from: new Date(input.from), to }
  const match = DURATION.exec((input.since ?? defaultSince).trim())
  if (!match)
    throw new Error(`Invalid duration "${input.since}": use a number followed by m, h or d, like 30m, 6h or 7d.`)
  return { from: new Date(to.getTime() - Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS]), to }
}

export interface ExplorerView {
  from: Date
  to: Date
  services?: string[]
  hosts?: string[]
  minLevel?: number
  search?: string
  requestId?: string
}

/** Link to the same view in the sonar UI, for the agent to hand to the user. */
export function explorerUrl(baseUrl: string, view: ExplorerView): string {
  const params = new URLSearchParams({ from: view.from.toISOString(), to: view.to.toISOString() })
  for (const service of view.services ?? [])
    params.append('service', service)
  for (const host of view.hosts ?? [])
    params.append('host', host)
  if (view.minLevel !== undefined)
    params.set('level', levelName(view.minLevel))
  if (view.search)
    params.set('q', view.search)
  if (view.requestId)
    params.set('request', view.requestId)
  return `${baseUrl.replace(/\/$/, '')}/?${params}`
}

function entryUrl(baseUrl: string, service: string, ts: Date, requestId: string | null): string {
  if (requestId)
    return explorerUrl(baseUrl, { from: new Date(ts.getTime() - REQUEST_AROUND_MS), to: new Date(ts.getTime() + REQUEST_AROUND_MS), requestId })
  return explorerUrl(baseUrl, { from: new Date(ts.getTime() - AROUND_MS), to: new Date(ts.getTime() + AROUND_MS), services: [service] })
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… (${text.length - max} more chars)` : text
}

/** Compact log line for agents: level name, no empty fields, attrs as capped JSON. Without a baseUrl, no link. */
export function formatLog(entry: LogEntry, baseUrl?: string) {
  const ts = new Date(entry.ts)
  const { docker: _docker, ...attrs } = entry.attrs as Record<string, unknown>
  const url = baseUrl && entryUrl(baseUrl, entry.service, ts, entry.requestId)
  return {
    time: ts.toISOString(),
    level: levelName(entry.level),
    service: entry.service,
    host: entry.host,
    msg: truncate(entry.msg, MAX_MSG_CHARS),
    ...(entry.requestId && { requestId: entry.requestId }),
    ...(Object.keys(attrs).length > 0 && { attrs: truncate(JSON.stringify(attrs), MAX_ATTRS_CHARS) }),
    ...(url && { url }),
  }
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)
const str = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value : undefined
const MAX_FRAMES = 30
const MAX_BREADCRUMBS = 10

function frameLine(frame: Json): string {
  const file = str(frame.filename) ?? str(frame.abs_path) ?? str(frame.module) ?? '?'
  const where = [file, frame.lineno, frame.colno].filter(v => v !== undefined && v !== null).join(':')
  const code = str(frame.context_line)?.trim()
  return `${str(frame.function) ?? '<anonymous>'} at ${where}${frame.in_app === true ? '' : ' (library)'}${code ? `\n    > ${code}` : ''}`
}

/** A Sentry event for agents: the exception chain innermost frame first, and the context worth reading. */
export function formatErrorEvent(payload: Json) {
  const exception = payload.exception
  const values = (isObject(exception) ? exception.values : exception)
  const chain = (Array.isArray(values) ? values.filter(isObject) : []).reverse().map((e) => {
    const stacktrace = isObject(e.stacktrace) ? e.stacktrace : {}
    const frames = (Array.isArray(stacktrace.frames) ? stacktrace.frames.filter(isObject) : []).reverse()
    const inApp = frames.filter(f => f.in_app === true)
    // App frames tell the story; library frames only when there is nothing else.
    const shown = (inApp.length ? inApp : frames).slice(0, MAX_FRAMES)
    return {
      exception: [str(e.type), str(e.value)].filter(Boolean).join(': '),
      stack: shown.map(frameLine),
      ...(frames.length > shown.length && { omittedFrames: frames.length - shown.length }),
    }
  })
  const message = isObject(payload.message) ? str(payload.message.formatted) : str(payload.message)
  const tags = payload.tags
  const tagEntries = Array.isArray(tags) ? tags.filter(Array.isArray) : isObject(tags) ? Object.entries(tags) : []
  const request = isObject(payload.request) ? payload.request : undefined
  const user = isObject(payload.user) ? payload.user : undefined
  const crumbs = isObject(payload.breadcrumbs) ? payload.breadcrumbs.values : payload.breadcrumbs
  return {
    ...(chain.length ? { exceptions: chain } : { message }),
    ...(str(payload.release) && { release: payload.release }),
    ...(str(payload.environment) && { environment: payload.environment }),
    ...(str(payload.transaction) && { transaction: payload.transaction }),
    ...(request && str(request.url) && { request: [str(request.method), str(request.url)].filter(Boolean).join(' ') }),
    ...(user && { user: str(user.email) ?? str(user.id) ?? str(user.username) }),
    ...(tagEntries.length && { tags: Object.fromEntries(tagEntries.map(([k, v]) => [String(k), String(v)])) }),
    ...(Array.isArray(crumbs) && crumbs.length && {
      breadcrumbs: crumbs.filter(isObject).slice(-MAX_BREADCRUMBS).map(b => [str(b.category), str(b.message)].filter(Boolean).join(': ')),
    }),
  }
}
