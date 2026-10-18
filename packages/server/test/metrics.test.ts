import type { MetricEvent } from '../src/metrics/scrape.ts'
import { gzipSync } from 'node:zlib'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bucketFor } from '../src/api/servers.ts'
import { app } from '../src/app.ts'
import { db } from '../src/db/index.ts'
import { assembler, flushScrapes } from '../src/ingest/metrics.ts'
import { ScrapeAssembler, toRows, toScrape } from '../src/metrics/scrape.ts'
import { compactBefore, hostWindows } from '../src/metrics/store.ts'
import { sessionCookie } from './auth-helpers.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const CONTAINER = 'a'.repeat(64)
const CGROUP = `system.slice/docker-${CONTAINER}.scope`

/** One host_metrics scrape as Vector's http sink sends it, `t` seconds in, with cumulative counters at `n`. */
function scrape(at: Date, n: number): MetricEvent[] {
  const timestamp = at.toISOString()
  const counter = (name: string, value: number, tags: Record<string, string> = {}) => ({ name, namespace: 'host', tags: { host: 'vps', ...tags }, timestamp, kind: 'absolute', counter: { value } })
  const gauge = (name: string, value: number, tags: Record<string, string> = {}) => ({ name, namespace: 'host', tags: { host: 'vps', ...tags }, timestamp, kind: 'absolute', gauge: { value } })
  return [
    // 2 cores, each 75 % idle over time: n seconds of idle for every n/3 of user.
    ...['0', '1'].flatMap(cpu => [counter('cpu_seconds_total', 3 * n, { cpu, mode: 'idle' }), counter('cpu_seconds_total', n, { cpu, mode: 'user' })]),
    gauge('logical_cpus', 2),
    gauge('memory_total_bytes', 4e9),
    gauge('memory_available_bytes', 3e9),
    gauge('load1', 0.5),
    gauge('filesystem_used_bytes', 20e9, { mountpoint: '/', filesystem: 'ext4' }),
    gauge('filesystem_total_bytes', 80e9, { mountpoint: '/', filesystem: 'ext4' }),
    gauge('filesystem_used_bytes', 1e6, { mountpoint: '/boot/efi', filesystem: 'vfat' }),
    counter('network_receive_bytes_total', 1000 * n, { device: 'eth0' }),
    counter('network_receive_bytes_total', 9999 * n, { device: 'tailscale0' }),
    counter('network_transmit_bytes_total', 500 * n, { device: 'eth0' }),
    counter('disk_read_bytes_total', 100 * n, { device: 'sda' }),
    counter('cgroup_cpu_usage_seconds_total', n / 2, { cgroup: CGROUP }),
    gauge('cgroup_memory_current_bytes', 256e6, { cgroup: CGROUP }),
    counter('cgroup_cpu_usage_seconds_total', 999, { cgroup: 'system.slice' }),
  ] as MetricEvent[]
}

describe('scrapes', () => {
  const t0 = new Date('2026-10-18T12:00:00Z')
  const t1 = new Date('2026-10-18T12:00:30Z')

  it('turns two scrapes into rates, shares and gauges', () => {
    const first = toScrape(t0, scrape(t0, 30))
    const second = toScrape(t1, scrape(t1, 60))
    const { host, containers } = toRows('apps', second, first, 30)
    expect(host).toMatchObject({ cpu: 0.25, cores: 2, memoryUsed: 1e9, diskUsed: 20e9, diskTotal: 80e9, netRx: 1000, netTx: 500, diskRead: 100, load1: 0.5 })
    // 15 s of CPU in 30 s, on a 2-core host: a quarter of the machine.
    expect(containers).toEqual([expect.objectContaining({ containerId: CONTAINER, cpu: 0.25, memory: 256e6 })])
  })

  it('gives no rates on the first scrape, after a long gap or across a counter reset', () => {
    const first = toScrape(t0, scrape(t0, 30))
    expect(toRows('apps', first, undefined, 30).host).toMatchObject({ cpu: null, netRx: null, memoryUsed: 1e9 })
    const late = new Date(t0.getTime() + 10 * 60_000)
    expect(toRows('apps', toScrape(late, scrape(late, 60)), first, 30).host.netRx).toBeNull()
    expect(toRows('apps', toScrape(t1, scrape(t1, 10)), first, 30).host.netRx).toBeNull()
  })

  it('waits for a scrape split across batches', () => {
    const assembler = new ScrapeAssembler(15_000)
    const events = scrape(t0, 30)
    assembler.add('apps', events.slice(0, 5))
    expect(assembler.take(t0.getTime() + 1000)).toEqual([])
    assembler.add('apps', events.slice(5))
    assembler.add('apps', scrape(t1, 60))
    const rows = assembler.take(t1.getTime() + 1000)
    expect(rows.map(r => r.host.ts)).toEqual([t0])
    expect(rows[0]!.host).toMatchObject({ memoryUsed: 1e9, diskTotal: 80e9 })
    expect(assembler.take(t1.getTime() + 20_000).map(r => r.host.cpu)).toEqual([0.25])
  })

  it('picks chart steps from the range and what is stored', () => {
    const now = Date.parse('2026-10-18T12:00:00Z')
    expect(bucketFor(new Date(now - 3600_000), new Date(now), now)).toBe(30)
    expect(bucketFor(new Date(now - DAY_MS), new Date(now), now)).toBe(900)
    expect(bucketFor(new Date(now - 7 * DAY_MS), new Date(now), now)).toBe(7200)
    expect(bucketFor(new Date(now - 3 * DAY_MS), new Date(now - 3 * DAY_MS + 3600_000), now)).toBe(300)
  })
})

describe('metric ingest and API', () => {
  let cookie: string

  beforeAll(async () => {
    cookie = await sessionCookie()
  })

  beforeEach(async () => {
    await db.execute(sql`TRUNCATE host_metric, container_metric, docker_container`)
  })

  afterAll(async () => {
    await db.$client.end()
  })

  function post(events: unknown[], token = 'test-token-apps') {
    return app.request('/ingest/metrics', {
      method: 'POST',
      headers: { 'authorization': `Bearer ${token}`, 'content-encoding': 'gzip' },
      body: gzipSync(events.map(e => JSON.stringify(e)).join('\n')),
    })
  }

  it('stores scrapes per host, names containers from their Docker config and serves them', async () => {
    const now = Date.now()
    const t0 = new Date(now - 60_000)
    const t1 = new Date(now - 30_000)
    expect((await post(scrape(t0, 30), 'nope')).status).toBe(401)
    expect((await post(scrape(t0, 30))).status).toBe(200)
    expect((await post(scrape(t1, 60))).status).toBe(200)
    await flushScrapes(now + 20_000)

    // Vector's trimmed Docker configs, the same container listed by two runs in one batch, and a malformed one.
    const named = await app.request('/ingest/containers', {
      method: 'POST',
      headers: { 'authorization': 'Bearer test-token-apps', 'content-encoding': 'gzip' },
      body: gzipSync([
        { id: CONTAINER, name: '/kinora-backend-v435fe-backend-1', labels: { 'com.docker.compose.project': 'kinora-backend-v435fe', 'com.docker.compose.service': 'backend', 'sonar.service': 'kinora-backend' } },
        { id: CONTAINER, name: '/kinora-backend-v435fe-backend-1', labels: { 'sonar.service': 'kinora-backend' } },
        { id: 'not-an-id', name: '/x' },
      ].map(e => JSON.stringify(e)).join('\n')),
    })
    expect(await named.json()).toEqual({ accepted: 2, rejected: 1 })
    expect((await app.request('/ingest/containers', { method: 'POST', body: '{}' })).status).toBe(401)

    const hosts = await (await app.request('/api/servers/hosts', { headers: { cookie } })).json() as any[]
    expect(hosts).toEqual([expect.objectContaining({ host: 'apps', cpu: 0.25, netRx: 1000, cores: 2 })])

    const query = new URLSearchParams({ from: new Date(now - 3600_000).toISOString(), to: new Date(now).toISOString() })
    const detail = await (await app.request(`/api/servers/hosts/apps?${query}`, { headers: { cookie } })).json() as any
    expect(detail.bucketSeconds).toBe(30)
    expect(detail.series.length).toBe(2)
    expect(detail.containers).toEqual([expect.objectContaining({ containerId: CONTAINER, name: 'kinora-backend-v435fe-backend-1', service: 'kinora-backend', cpu: 0.25, memory: 256e6 })])
    expect(detail.containers[0].history.length).toBe(2)
  })

  it('sums up each host\'s recent window for the alerts', async () => {
    const now = Date.now()
    for (let i = 0; i <= 4; i++)
      assembler.add('web', scrape(new Date(now - (4 - i) * 30_000), 30 * (i + 1)))
    await flushScrapes(now + 20_000)
    const [apps] = await hostWindows(5, new Date(now))
    expect(apps).toMatchObject({ host: 'web', cpuAvg: 0.25, memoryMin: 0.25, diskMin: 0.25 })
    expect(apps!.lastTs.getTime() - apps!.firstTs.getTime()).toBe(120_000)
  })

  it('compacts raw scrapes into 5-minute averages', async () => {
    const base = Date.parse('2026-10-10T12:00:00Z')
    for (let i = 0; i <= 12; i++) {
      const at = new Date(base + i * 30_000)
      assembler.add('ops', scrape(at, 30 * (i + 1)))
    }
    await flushScrapes(base + 3600_000)

    await compactBefore(new Date(base + 5 * 60_000 + 10_000))
    const rows = (await db.execute<{ ts: Date, bucket_seconds: number, memory_used: number }>(sql`SELECT ts, bucket_seconds, memory_used FROM host_metric WHERE host = 'ops' ORDER BY ts`)).rows
    expect(rows[0]).toMatchObject({ bucket_seconds: 300, memory_used: 1e9 })
    expect(new Date(rows[0]!.ts).toISOString()).toBe('2026-10-10T12:00:00.000Z')
    // Ten raw rows became one; the next bucket isn't over yet and stays raw.
    expect(rows.length).toBe(1 + 3)
    expect((await db.execute(sql`SELECT count(*)::int AS n FROM container_metric WHERE host = 'ops' AND bucket_seconds = 300`)).rows[0]).toEqual({ n: 1 })
  })
})
