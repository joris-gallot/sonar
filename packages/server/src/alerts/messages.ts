import type { AlertSample } from '../db/schemas/index.ts'
import type { LiveFilters } from '../logs/live.ts'
import { LOG_LEVELS } from '../logs/store.ts'
import { escapeHtml } from './telegram.ts'

const SAMPLE_MAX_CHARS = 300
const levelNames = new Map<number, string>(Object.entries(LOG_LEVELS).map(([name, value]) => [value, name]))

export function matchingLogs(count: number): string {
  return `${count} matching log${count === 1 ? '' : 's'}`
}

export function levelName(level: number): string {
  return levelNames.get(level) ?? String(level)
}

/** Explorer URL showing the logs behind an alert. */
export function explorerUrl(baseUrl: string, filters: LiveFilters, from: Date, to: Date): string {
  const params = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() })
  for (const service of filters.services ?? [])
    params.append('service', service)
  for (const host of filters.hosts ?? [])
    params.append('host', host)
  if (filters.minLevel !== undefined && levelNames.has(filters.minLevel))
    params.set('level', levelName(filters.minLevel))
  if (filters.search)
    params.set('q', filters.search)
  return `${baseUrl.replace(/\/$/, '')}/?${params}`
}

/** What a log rule watches, e.g. "kinora-backend on apps, warn and above". */
export function describeLogFilters(filters: LiveFilters): string {
  const services = filters.services?.length ? filters.services.join(', ') : undefined
  const hosts = filters.hosts?.length ? filters.hosts.join(', ') : undefined
  const parts = [services && hosts ? `${services} on ${hosts}` : services ?? (hosts ? `host ${hosts}` : 'any service')]
  if (filters.minLevel !== undefined)
    parts.push(`${levelName(filters.minLevel)} and above`)
  if (filters.search)
    parts.push(`matching “${filters.search}”`)
  return parts.join(', ')
}

function sampleLine(sample: AlertSample): string {
  const msg = sample.msg.length > SAMPLE_MAX_CHARS ? `${sample.msg.slice(0, SAMPLE_MAX_CHARS)}…` : sample.msg
  return `<b>${escapeHtml(sample.service)}</b> ${levelName(sample.level)}: <code>${escapeHtml(msg)}</code>`
}

export function thresholdMessage(input: { ruleName: string, count: number, threshold: number, windowMinutes: number, sample?: AlertSample, url: string }): string {
  return [
    `🔴 <b>${escapeHtml(input.ruleName)}</b>`,
    `${matchingLogs(input.count)} in the last ${input.windowMinutes} min (alert at ${input.threshold}).`,
    ...(input.sample ? [sampleLine(input.sample)] : []),
    `<a href="${escapeHtml(input.url)}">Open in sonar</a>`,
  ].join('\n')
}

export function silenceMessage(input: { ruleName: string, source: string, windowMinutes: number, url: string }): string {
  return [
    `🔕 <b>${escapeHtml(input.ruleName)}</b>`,
    `No logs from <b>${escapeHtml(input.source)}</b> for ${input.windowMinutes} min.`,
    `<a href="${escapeHtml(input.url)}">Open in sonar</a>`,
  ].join('\n')
}

export function recoveryMessage(input: { ruleName: string, source: string }): string {
  return `🟢 <b>${escapeHtml(input.ruleName)}</b>\n<b>${escapeHtml(input.source)}</b> is logging again.`
}
