import type { MetricName } from '../db/schemas/index.ts'
import type { HostWindow } from '../metrics/store.ts'
import { escapeHtml } from './telegram.ts'

// Back under the threshold by this many points before it counts as recovered, so a value hovering on the line doesn't flap.
export const RECOVERY_MARGIN = 0.05
// A held condition needs the window covered: a host that just started reporting hasn't held anything yet.
const COVERAGE = 0.9

export const METRIC_LABEL: Record<Exclude<MetricName, 'silent'>, string> = { cpu: 'CPU', memory: 'Memory', disk: 'Disk' }

export interface MetricReading {
  // What the rule compares: a share (0 to 1), or for `silent` the minutes since the last scrape.
  value: number
  firing: boolean
  recovered: boolean
}

/**
 * Where a host stands against a metric rule. CPU fires on its mean over the window, memory and disk when they stayed
 * above the threshold the whole window, `silent` when no scrape arrived for the window.
 */
export function readMetric(metric: MetricName, thresholdPercent: number, windowMinutes: number, window: HostWindow | undefined, lastSeen: Date, now: number): MetricReading | undefined {
  if (metric === 'silent') {
    const minutes = (now - lastSeen.getTime()) / 60_000
    return { value: minutes, firing: minutes >= windowMinutes, recovered: minutes < windowMinutes }
  }
  if (!window)
    return undefined
  const value = metric === 'cpu' ? window.cpuAvg : metric === 'memory' ? window.memoryMin : window.diskMin
  if (value === null)
    return undefined
  const threshold = thresholdPercent / 100
  const covered = now - window.firstTs.getTime() >= windowMinutes * 60_000 * COVERAGE
  return { value, firing: covered && value >= threshold, recovered: value < threshold - RECOVERY_MARGIN }
}

function serversUrl(baseUrl: string, host: string): string {
  return `${baseUrl.replace(/\/$/, '')}/servers?host=${encodeURIComponent(host)}`
}

const percent = (share: number) => `${Math.round(share * 100)}%`

export function metricSummary(metric: MetricName, host: string, value: number, windowMinutes: number): string {
  if (metric === 'silent')
    return `No metrics from ${host} for ${Math.floor(value)} min`
  const held = metric === 'cpu' ? `averaged ${percent(value)} over ${windowMinutes} min` : `above ${percent(value)} for ${windowMinutes} min`
  return `${METRIC_LABEL[metric]} on ${host} ${held}`
}

export function metricMessage(input: { ruleName: string, metric: MetricName, host: string, value: number, thresholdPercent: number, windowMinutes: number, baseUrl: string }): string {
  const detail = input.metric === 'silent'
    ? `No metrics from <b>${escapeHtml(input.host)}</b> for ${Math.floor(input.value)} min: Vector or the server is down.`
    : `${METRIC_LABEL[input.metric]} on <b>${escapeHtml(input.host)}</b> ${input.metric === 'cpu' ? 'averaged' : 'stayed above'} ${percent(input.value)} over ${input.windowMinutes} min (alert at ${input.thresholdPercent}%).`
  return [`${input.metric === 'silent' ? '🔕' : '🔴'} <b>${escapeHtml(input.ruleName)}</b>`, detail, `<a href="${escapeHtml(serversUrl(input.baseUrl, input.host))}">Open in sonar</a>`].join('\n')
}

export function metricRecoveryMessage(input: { ruleName: string, metric: MetricName, host: string, value: number }): string {
  const detail = input.metric === 'silent'
    ? `<b>${escapeHtml(input.host)}</b> is sending metrics again.`
    : `${METRIC_LABEL[input.metric]} on <b>${escapeHtml(input.host)}</b> is back to ${percent(input.value)}.`
  return `🟢 <b>${escapeHtml(input.ruleName)}</b>\n${detail}`
}

export function metricRecoverySummary(metric: MetricName, host: string, value: number): string {
  return metric === 'silent' ? `${host} is sending metrics again` : `${METRIC_LABEL[metric]} on ${host} back to ${percent(value)}`
}
