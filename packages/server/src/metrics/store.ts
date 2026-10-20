import type { ContainerMetricRow, HostMetricRow } from '../db/schemas/index.ts'
import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { containerMetric, dockerContainer, hostMetric } from '../db/schemas/index.ts'

export const COMPACT_SECONDS = 300

export async function insertScrapes(scrapes: { host: HostMetricRow, containers: ContainerMetricRow[] }[]): Promise<void> {
  if (!scrapes.length)
    return
  const containers = scrapes.flatMap(s => s.containers)
  await db.transaction(async (tx) => {
    await tx.insert(hostMetric).values(scrapes.map(s => s.host)).onConflictDoNothing()
    if (containers.length)
      await tx.insert(containerMetric).values(containers).onConflictDoNothing()
  })
}

/**
 * Replaces raw rows older than `before` with 5-minute averages, so a month of history stays small.
 * Gauges and rates average alike; the bucket keeps the time of its start.
 */
export async function compactBefore(before: Date): Promise<{ hosts: number, containers: number }> {
  // On a bucket boundary: a bucket compacted in two goes would keep only its first half.
  const cutoff = new Date(Math.floor(before.getTime() / (COMPACT_SECONDS * 1000)) * COMPACT_SECONDS * 1000)
  return db.transaction(async (tx) => {
    const bucket = sql`date_bin(make_interval(secs => ${COMPACT_SECONDS}), ts, timestamptz '2000-01-01')`
    const raw = sql`bucket_seconds < ${COMPACT_SECONDS} AND ts < ${cutoff}`
    const hosts = await tx.execute(sql`
      WITH moved AS (DELETE FROM host_metric WHERE ${raw} RETURNING *)
      INSERT INTO host_metric (host, ts, bucket_seconds, cpu, cores, memory_used, memory_total, swap_used, swap_total, load1, load5, load15, disk_used, disk_total, disk_read, disk_write, net_rx, net_tx)
      SELECT host, ${bucket}, ${COMPACT_SECONDS}, avg(cpu), max(cores), avg(memory_used), max(memory_total), avg(swap_used), max(swap_total),
        avg(load1), avg(load5), avg(load15), avg(disk_used), max(disk_total), avg(disk_read), avg(disk_write), avg(net_rx), avg(net_tx)
      FROM moved GROUP BY 1, 2
      ON CONFLICT (host, ts) DO NOTHING`)
    const containers = await tx.execute(sql`
      WITH moved AS (DELETE FROM container_metric WHERE ${raw} RETURNING *)
      INSERT INTO container_metric (host, container_id, ts, bucket_seconds, cpu, memory)
      SELECT host, container_id, ${bucket}, ${COMPACT_SECONDS}, avg(cpu), avg(memory)
      FROM moved GROUP BY 1, 2, 3
      ON CONFLICT (host, container_id, ts) DO NOTHING`)
    return { hosts: hosts.rowCount ?? 0, containers: containers.rowCount ?? 0 }
  })
}

export async function deleteMetricsBefore(cutoff: Date): Promise<number> {
  const hosts = await db.delete(hostMetric).where(lt(hostMetric.ts, cutoff))
  const containers = await db.delete(containerMetric).where(lt(containerMetric.ts, cutoff))
  await db.delete(dockerContainer).where(lt(dockerContainer.lastSeenAt, cutoff))
  return (hosts.rowCount ?? 0) + (containers.rowCount ?? 0)
}

export interface SeenContainer { host: string, containerId: string, name: string, service: string }

/** Remembers which container id is which service (metrics only carry ids). */
export async function recordContainers(containers: SeenContainer[], at: Date): Promise<void> {
  // One row per container: a batch can hold two of Vector's runs, and an upsert can't touch a row twice.
  const unique = [...new Map(containers.map(c => [`${c.host} ${c.containerId}`, c])).values()]
  if (!unique.length)
    return
  await db.insert(dockerContainer).values(unique.map(c => ({ ...c, lastSeenAt: at }))).onConflictDoUpdate({
    target: [dockerContainer.host, dockerContainer.containerId],
    set: { name: sql`excluded.name`, service: sql`excluded.service`, lastSeenAt: sql`excluded.last_seen_at` },
  })
}

/** The latest row of every host. */
export async function latestHosts() {
  return db.selectDistinctOn([hostMetric.host]).from(hostMetric).orderBy(hostMetric.host, desc(hostMetric.ts))
}

/**
 * Each container's latest row on a host within the last `withinMs`, with the name the logs gave it.
 * Deduped by name (falling back to the container id when it isn't named yet), not by container id:
 * a redeploy gives a container a new id but keeps its name, and the old id's last scrape stays
 * within the window for a while, so deduping by id alone would show both as separate containers.
 */
export async function latestContainers(host: string, withinMs: number, now = new Date()) {
  const key = sql`coalesce(${dockerContainer.name}, ${containerMetric.containerId})`
  return db.selectDistinctOn([key], {
    containerId: containerMetric.containerId,
    ts: containerMetric.ts,
    cpu: containerMetric.cpu,
    memory: containerMetric.memory,
    name: dockerContainer.name,
    service: dockerContainer.service,
  }).from(containerMetric)
    .leftJoin(dockerContainer, and(eq(dockerContainer.host, host), eq(dockerContainer.containerId, containerMetric.containerId)))
    .where(and(eq(containerMetric.host, host), gte(containerMetric.ts, new Date(now.getTime() - withinMs))))
    .orderBy(key, desc(containerMetric.ts))
}

const avg = (column: unknown) => sql<number | null>`avg(${column})`.mapWith(v => v === null ? null : Number(v))
const maxOf = (column: unknown) => sql<number | null>`max(${column})`.mapWith(v => v === null ? null : Number(v))

export interface HostWindow {
  host: string
  firstTs: Date
  lastTs: Date
  cpuAvg: number | null
  memoryMin: number | null
  diskMin: number | null
}

/** Each host's last `minutes`: mean CPU, and memory and disk at their lowest (what held over the whole window). */
export async function hostWindows(minutes: number, now = new Date()): Promise<HostWindow[]> {
  const rows = await db.select({
    host: hostMetric.host,
    firstTs: sql<Date>`min(${hostMetric.ts})`.mapWith(v => new Date(v)),
    lastTs: sql<Date>`max(${hostMetric.ts})`.mapWith(v => new Date(v)),
    cpuAvg: avg(hostMetric.cpu),
    memoryMin: sql<number | null>`min(${hostMetric.memoryUsed} / nullif(${hostMetric.memoryTotal}, 0))`.mapWith(v => v === null ? null : Number(v)),
    diskMin: sql<number | null>`min(${hostMetric.diskUsed} / nullif(${hostMetric.diskTotal}, 0))`.mapWith(v => v === null ? null : Number(v)),
  }).from(hostMetric).where(gte(hostMetric.ts, new Date(now.getTime() - minutes * 60_000))).groupBy(hostMetric.host)
  return rows
}

/** A host's metrics over a range, averaged into buckets of `bucketSeconds`. */
export async function hostSeries(host: string, from: Date, to: Date, bucketSeconds: number) {
  const bucket = sql<Date>`date_bin(make_interval(secs => ${bucketSeconds}), ${hostMetric.ts}, timestamptz '2000-01-01')`
  return db.select({
    ts: bucket.mapWith(v => new Date(v).toISOString()),
    cpu: avg(hostMetric.cpu),
    memoryUsed: avg(hostMetric.memoryUsed),
    memoryTotal: maxOf(hostMetric.memoryTotal),
    swapUsed: avg(hostMetric.swapUsed),
    load1: avg(hostMetric.load1),
    diskUsed: avg(hostMetric.diskUsed),
    diskTotal: maxOf(hostMetric.diskTotal),
    diskRead: avg(hostMetric.diskRead),
    diskWrite: avg(hostMetric.diskWrite),
    netRx: avg(hostMetric.netRx),
    netTx: avg(hostMetric.netTx),
  }).from(hostMetric).where(and(eq(hostMetric.host, host), gte(hostMetric.ts, from), lt(hostMetric.ts, to))).groupBy(sql`1`).orderBy(asc(sql`1`))
}

/** CPU and memory of some containers over a range, in buckets of `bucketSeconds`. */
export async function containerSeries(host: string, containerIds: string[], from: Date, to: Date, bucketSeconds: number) {
  if (!containerIds.length)
    return []
  const bucket = sql<Date>`date_bin(make_interval(secs => ${bucketSeconds}), ${containerMetric.ts}, timestamptz '2000-01-01')`
  return db.select({
    containerId: containerMetric.containerId,
    ts: bucket.mapWith(v => new Date(v).toISOString()),
    cpu: avg(containerMetric.cpu),
    memory: avg(containerMetric.memory),
  }).from(containerMetric).where(and(eq(containerMetric.host, host), inArray(containerMetric.containerId, containerIds), gte(containerMetric.ts, from), lt(containerMetric.ts, to))).groupBy(sql`1`, sql`2`).orderBy(asc(sql`2`))
}
