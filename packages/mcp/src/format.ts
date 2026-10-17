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
