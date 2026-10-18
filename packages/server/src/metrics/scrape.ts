import type { ContainerMetricRow, HostMetricRow } from '../db/schemas/index.ts'
import { z } from 'zod'

// A metric event of Vector's host_metrics source, as its http sink encodes it in JSON.
const metricSchema = z.looseObject({
  name: z.string(),
  tags: z.record(z.string(), z.string().nullable()).optional(),
  timestamp: z.string(),
  counter: z.object({ value: z.number() }).optional(),
  gauge: z.object({ value: z.number() }).optional(),
})

export type MetricEvent = z.infer<typeof metricSchema>

export function parseMetric(raw: unknown): MetricEvent | undefined {
  const parsed = metricSchema.safeParse(raw)
  return parsed.success && (parsed.data.counter || parsed.data.gauge) ? parsed.data : undefined
}

// Interfaces that would count the same bytes twice (the tailnet rides on the main interface) or never leave the host.
const VIRTUAL_INTERFACE = /^(?:lo|veth|docker|br-|tailscale|cni|flannel|virbr)/

// systemd cgroup driver (system.slice/docker-<id>.scope) or cgroupfs (docker/<id>).
const CONTAINER_CGROUP = /(?:docker-([0-9a-f]{64})\.scope|docker\/([0-9a-f]{64}))$/

export function containerIdOf(cgroup: string | null | undefined): string | undefined {
  const match = cgroup?.match(CONTAINER_CGROUP)
  return match?.[1] ?? match?.[2]
}

/** Everything one scrape said about a host: counters still cumulative, gauges as read. */
export interface Scrape {
  ts: Date
  cpuTotal?: number
  cpuIdle?: number
  cores?: number
  memoryTotal?: number
  memoryAvailable?: number
  swapTotal?: number
  swapUsed?: number
  load1?: number
  load5?: number
  load15?: number
  diskUsed?: number
  diskTotal?: number
  diskRead?: number
  diskWrite?: number
  netRx?: number
  netTx?: number
  containers: Map<string, { cpuSeconds?: number, memory?: number }>
}

const add = (current: number | undefined, value: number) => (current ?? 0) + value

export function toScrape(ts: Date, events: MetricEvent[]): Scrape {
  const s: Scrape = { ts, containers: new Map() }
  for (const e of events) {
    const value = (e.counter ?? e.gauge)!.value
    const tags = e.tags ?? {}
    switch (e.name) {
      case 'cpu_seconds_total':
        s.cpuTotal = add(s.cpuTotal, value)
        if (tags.mode === 'idle' || tags.mode === 'io_wait')
          s.cpuIdle = add(s.cpuIdle, value)
        break
      case 'logical_cpus': s.cores = value
        break
      case 'memory_total_bytes': s.memoryTotal = value
        break
      case 'memory_available_bytes': s.memoryAvailable = value
        break
      case 'memory_swap_total_bytes': s.swapTotal = value
        break
      case 'memory_swap_used_bytes': s.swapUsed = value
        break
      case 'load1': s.load1 = value
        break
      case 'load5': s.load5 = value
        break
      case 'load15': s.load15 = value
        break
      case 'filesystem_used_bytes':
        if (tags.mountpoint === '/')
          s.diskUsed = value
        break
      case 'filesystem_total_bytes':
        if (tags.mountpoint === '/')
          s.diskTotal = value
        break
      case 'disk_read_bytes_total': s.diskRead = add(s.diskRead, value)
        break
      case 'disk_written_bytes_total': s.diskWrite = add(s.diskWrite, value)
        break
      case 'network_receive_bytes_total':
        if (!VIRTUAL_INTERFACE.test(tags.device ?? ''))
          s.netRx = add(s.netRx, value)
        break
      case 'network_transmit_bytes_total':
        if (!VIRTUAL_INTERFACE.test(tags.device ?? ''))
          s.netTx = add(s.netTx, value)
        break
      case 'cgroup_cpu_usage_seconds_total':
      case 'cgroup_memory_current_bytes': {
        const id = containerIdOf(tags.cgroup)
        if (!id)
          break
        const container = s.containers.get(id) ?? {}
        if (e.name === 'cgroup_memory_current_bytes')
          container.memory = value
        else
          container.cpuSeconds = value
        s.containers.set(id, container)
        break
      }
    }
  }
  return s
}

// Longer than this between two scrapes (Vector restarted, sonar was down): no rate, rather than a smeared one.
const MAX_GAP_MS = 5 * 60 * 1000

/** Per second between two cumulative readings; nothing across a counter reset or a long gap. */
function rate(current: number | undefined, previous: number | undefined, seconds: number): number | null {
  if (current === undefined || previous === undefined || seconds <= 0)
    return null
  const delta = current - previous
  return delta >= 0 ? delta / seconds : null
}

/** The rows a scrape stores, rates taken against the previous scrape of the same host. */
export function toRows(host: string, current: Scrape, previous: Scrape | undefined, bucketSeconds: number): { host: HostMetricRow, containers: ContainerMetricRow[] } {
  const gap = previous ? current.ts.getTime() - previous.ts.getTime() : Infinity
  const prev = gap > 0 && gap <= MAX_GAP_MS ? previous : undefined
  const seconds = gap / 1000
  const busy = prev && current.cpuTotal !== undefined && prev.cpuTotal !== undefined && current.cpuIdle !== undefined && prev.cpuIdle !== undefined
    ? { total: current.cpuTotal - prev.cpuTotal, idle: current.cpuIdle - prev.cpuIdle }
    : undefined
  const cores = current.cores ?? prev?.cores
  return {
    host: {
      host,
      ts: current.ts,
      bucketSeconds,
      cpu: busy && busy.total > 0 ? Math.min(1, Math.max(0, (busy.total - busy.idle) / busy.total)) : null,
      cores: cores ?? null,
      memoryUsed: current.memoryTotal !== undefined && current.memoryAvailable !== undefined ? current.memoryTotal - current.memoryAvailable : null,
      memoryTotal: current.memoryTotal ?? null,
      swapUsed: current.swapUsed ?? null,
      swapTotal: current.swapTotal ?? null,
      load1: current.load1 ?? null,
      load5: current.load5 ?? null,
      load15: current.load15 ?? null,
      diskUsed: current.diskUsed ?? null,
      diskTotal: current.diskTotal ?? null,
      diskRead: rate(current.diskRead, prev?.diskRead, seconds),
      diskWrite: rate(current.diskWrite, prev?.diskWrite, seconds),
      netRx: rate(current.netRx, prev?.netRx, seconds),
      netTx: rate(current.netTx, prev?.netTx, seconds),
    },
    containers: [...current.containers].map(([containerId, c]) => {
      const busySeconds = rate(c.cpuSeconds, prev?.containers.get(containerId)?.cpuSeconds, seconds)
      return {
        host,
        containerId,
        ts: current.ts,
        bucketSeconds,
        cpu: busySeconds !== null && cores ? busySeconds / cores : null,
        memory: c.memory ?? null,
      }
    }),
  }
}

/**
 * Gathers a host's metric events into whole scrapes. Vector stamps every metric of a scrape with the same time,
 * but a scrape can straddle two HTTP batches: it is complete once a later scrape of the host shows up, or after a delay.
 */
export class ScrapeAssembler {
  private pending = new Map<string, Map<number, MetricEvent[]>>()
  private last = new Map<string, Scrape>()
  private readonly settleMs: number

  constructor(settleMs: number) {
    this.settleMs = settleMs
  }

  add(host: string, events: MetricEvent[]): void {
    const byTs = this.pending.get(host) ?? new Map<number, MetricEvent[]>()
    for (const e of events) {
      const ts = Date.parse(e.timestamp)
      if (Number.isNaN(ts))
        continue
      const list = byTs.get(ts) ?? []
      list.push(e)
      byTs.set(ts, list)
    }
    this.pending.set(host, byTs)
  }

  /** Completed scrapes, oldest first, turned into rows. */
  take(now: number): { host: HostMetricRow, containers: ContainerMetricRow[] }[] {
    const out: { host: HostMetricRow, containers: ContainerMetricRow[] }[] = []
    for (const [host, byTs] of this.pending) {
      const times = [...byTs.keys()].sort((a, b) => a - b)
      const newest = times.at(-1)!
      for (const ts of times) {
        if (ts === newest && now - ts < this.settleMs)
          continue
        const scrape = toScrape(new Date(ts), byTs.get(ts)!)
        byTs.delete(ts)
        const previous = this.last.get(host)
        // Late events of an older scrape are dropped: rates only go forward.
        if (previous && previous.ts.getTime() >= ts)
          continue
        const interval = previous ? Math.round((ts - previous.ts.getTime()) / 1000) : 30
        out.push(toRows(host, scrape, previous, Math.max(1, Math.min(interval, 300))))
        this.last.set(host, scrape)
      }
      if (!byTs.size)
        this.pending.delete(host)
    }
    return out
  }
}
