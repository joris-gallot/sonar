import type { alertEvent, alertRule, AlertSample } from '../db/schemas/index.ts'
import type { LiveFilters } from '../logs/live.ts'
import type { LogEntry, LogFilters } from '../logs/store.ts'
import type { HostWindow } from '../metrics/store.ts'
import type { SendResult } from './telegram.ts'
import { matchesFilters } from '../logs/live.ts'
import { explorerUrl, matchingLogs, recoveryMessage, silenceMessage, thresholdMessage } from './messages.ts'
import { metricMessage, metricRecoveryMessage, metricRecoverySummary, metricSummary, readMetric } from './metrics.ts'

export type AlertRule = typeof alertRule.$inferSelect
export type NewAlertEvent = Omit<typeof alertEvent.$inferInsert, 'id'>

export interface AlertEngineDeps {
  loadRules: () => Promise<AlertRule[]>
  countLogs: (filters: LogFilters) => Promise<number>
  // Every host's last scrape, and each host's last `minutes` of metrics.
  hostsLastSeen: () => Promise<{ host: string, ts: Date }[]>
  hostWindows: (minutes: number) => Promise<HostWindow[]>
  notify: (html: string) => Promise<SendResult>
  recordEvent: (event: NewAlertEvent) => Promise<void>
  markFired: (ruleId: string, at: Date) => Promise<void>
  onError: (err: unknown) => void
  baseUrl: string
  now?: () => number
}

const MINUTE_MS = 60_000

function toSample(entry: LogEntry): AlertSample {
  return { logId: entry.id, ts: entry.ts.toISOString(), service: entry.service, host: entry.host, level: entry.level, msg: entry.msg }
}

/** The most severe entry, the newest one among equals: what the notification shows. */
function pickSample(entries: LogEntry[]): LogEntry {
  return entries.reduce((best, entry) => (entry.level >= best.level ? entry : best))
}

/**
 * Evaluates alert rules against freshly ingested logs (threshold rules) and on a timer
 * (silence rules). State is in memory: after a restart, windows start empty and silences
 * are measured from the start.
 */
export function createAlertEngine(deps: AlertEngineDeps) {
  const now = deps.now ?? Date.now
  let rules: AlertRule[] = []
  // Threshold rules: reception times of matching logs, capped at the threshold (enough to decide).
  const windows = new Map<string, number[]>()
  const samples = new Map<string, LogEntry>()
  // Silence rules: last time a matching log arrived, and the rules currently in silence.
  const lastSeen = new Map<string, number>()
  const silenced = new Set<string>()
  // Rules with a notification in flight, so a burst doesn't fire twice.
  const firing = new Set<string>()
  // Metric rules: the (rule, host) pairs in alert, and when each last fired (the cooldown is per host).
  const metricAlerts = new Set<string>()
  const metricFiredAt = new Map<string, number>()

  async function deliver(rule: AlertRule, kind: NewAlertEvent['kind'], summary: string, html: string, sample?: AlertSample): Promise<void> {
    const result = await deps.notify(html)
    await deps.recordEvent({
      ruleId: rule.id,
      ruleName: rule.name,
      kind,
      firedAt: new Date(now()),
      summary,
      sample: sample ?? null,
      delivered: result.ok,
      error: result.ok ? null : result.error,
    })
  }

  async function fireThreshold(rule: AlertRule): Promise<void> {
    firing.add(rule.id)
    try {
      const to = new Date(now())
      const from = new Date(to.getTime() - rule.windowMinutes * MINUTE_MS)
      const count = await deps.countLogs({ ...rule.filters, from, to })
      const entry = samples.get(rule.id)
      const sample = entry && toSample(entry)
      const url = explorerUrl(deps.baseUrl, rule.filters, from, to)
      await deliver(rule, 'threshold', `${matchingLogs(count)} in ${rule.windowMinutes} min`, thresholdMessage({ ruleName: rule.name, count, threshold: rule.threshold, windowMinutes: rule.windowMinutes, sample, url }), sample)
      rule.lastFiredAt = to
      await deps.markFired(rule.id, to)
      windows.set(rule.id, [])
      samples.delete(rule.id)
    }
    finally {
      firing.delete(rule.id)
    }
  }

  function inCooldown(rule: AlertRule, at: number): boolean {
    return !!rule.lastFiredAt && at - rule.lastFiredAt.getTime() < rule.cooldownMinutes * MINUTE_MS
  }

  function trackThreshold(rule: AlertRule, matching: LogEntry[], at: number): void {
    const windowStart = at - rule.windowMinutes * MINUTE_MS
    const times = (windows.get(rule.id) ?? []).filter(t => t >= windowStart)
    for (let i = 0; i < matching.length && times.length < rule.threshold; i++)
      times.push(at)
    // Keep only the newest `threshold` times: older ones can't change the decision.
    windows.set(rule.id, times.slice(-rule.threshold))
    const current = samples.get(rule.id)
    samples.set(rule.id, pickSample(current ? [current, ...matching] : matching))

    if (times.length >= rule.threshold && !inCooldown(rule, at) && !firing.has(rule.id))
      fireThreshold(rule).catch(deps.onError)
  }

  function service(rule: AlertRule): string {
    return rule.filters.services?.[0] ?? 'the service'
  }

  return {
    async reload(): Promise<void> {
      const loaded = await deps.loadRules()
      const ids = new Set(loaded.map(r => r.id))
      for (const map of [windows, samples, lastSeen]) {
        for (const id of map.keys()) {
          if (!ids.has(id))
            map.delete(id)
        }
      }
      for (const id of silenced) {
        if (!ids.has(id))
          silenced.delete(id)
      }
      for (const key of [...metricAlerts, ...metricFiredAt.keys()]) {
        if (!ids.has(key.split(' ')[0]!)) {
          metricAlerts.delete(key)
          metricFiredAt.delete(key)
        }
      }
      const at = now()
      for (const rule of loaded) {
        if (rule.kind === 'silence' && !lastSeen.has(rule.id))
          lastSeen.set(rule.id, at)
      }
      rules = loaded
    },

    /** Feed newly ingested logs (subscribed to the live bus). */
    handle(entries: LogEntry[]): void {
      const at = now()
      for (const rule of rules) {
        if (!rule.enabled)
          continue
        const matching = entries.filter(entry => matchesFilters(entry, rule.filters as LiveFilters))
        if (matching.length === 0)
          continue
        if (rule.kind === 'threshold') {
          trackThreshold(rule, matching, at)
          continue
        }
        lastSeen.set(rule.id, at)
        if (silenced.delete(rule.id))
          deliver(rule, 'recovery', `${service(rule)} is logging again`, recoveryMessage({ ruleName: rule.name, service: service(rule) })).catch(deps.onError)
      }
    },

    /** Fires silence rules whose service has been quiet for the whole window. Called on a timer. */
    async checkSilences(): Promise<void> {
      const at = now()
      for (const rule of rules) {
        if (!rule.enabled || rule.kind !== 'silence' || silenced.has(rule.id))
          continue
        const last = lastSeen.get(rule.id) ?? at
        if (at - last < rule.windowMinutes * MINUTE_MS)
          continue
        silenced.add(rule.id)
        const url = explorerUrl(deps.baseUrl, rule.filters, new Date(last - rule.windowMinutes * MINUTE_MS), new Date(at))
        await deliver(rule, 'silence', `No logs from ${service(rule)} for ${rule.windowMinutes} min`, silenceMessage({ ruleName: rule.name, service: service(rule), windowMinutes: rule.windowMinutes, url }))
        rule.lastFiredAt = new Date(at)
        await deps.markFired(rule.id, new Date(at))
      }
    },

    /**
     * Fires metric rules per host, once per episode: a host stays in alert until it recovers, which sends a message too.
     * Called on a timer.
     */
    async checkMetrics(): Promise<void> {
      const metricRules = rules.filter(r => r.enabled && r.kind === 'metric' && r.metric)
      if (!metricRules.length)
        return
      const at = now()
      const lastSeen = await deps.hostsLastSeen()
      const windows = new Map<number, Map<string, HostWindow>>()
      for (const minutes of new Set(metricRules.map(r => r.windowMinutes)))
        windows.set(minutes, new Map((await deps.hostWindows(minutes)).map(w => [w.host, w])))

      for (const rule of metricRules) {
        const metric = rule.metric!
        const hosts = lastSeen.filter(h => !rule.filters.hosts?.length || rule.filters.hosts.includes(h.host))
        for (const { host, ts } of hosts) {
          const reading = readMetric(metric, rule.threshold, rule.windowMinutes, windows.get(rule.windowMinutes)?.get(host), ts, at)
          if (!reading)
            continue
          const key = `${rule.id} ${host}`
          if (metricAlerts.has(key)) {
            if (reading.recovered) {
              metricAlerts.delete(key)
              await deliver(rule, 'recovery', metricRecoverySummary(metric, host, reading.value), metricRecoveryMessage({ ruleName: rule.name, metric, host, value: reading.value }))
            }
            continue
          }
          const last = metricFiredAt.get(key)
          if (!reading.firing || (last !== undefined && at - last < rule.cooldownMinutes * MINUTE_MS))
            continue
          metricAlerts.add(key)
          metricFiredAt.set(key, at)
          await deliver(rule, 'metric', metricSummary(metric, host, reading.value, rule.windowMinutes), metricMessage({ ruleName: rule.name, metric, host, value: reading.value, thresholdPercent: rule.threshold, windowMinutes: rule.windowMinutes, baseUrl: deps.baseUrl }))
          rule.lastFiredAt = new Date(at)
          await deps.markFired(rule.id, new Date(at))
        }
      }
    },
  }
}

export type AlertEngine = ReturnType<typeof createAlertEngine>
