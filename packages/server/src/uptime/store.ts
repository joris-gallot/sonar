import type { UptimeCheck, UptimeIncident, UptimeStatus } from '../db/schemas/index.ts'
import type { ProbeResult } from './probe.ts'
import type { Transition } from './state.ts'
import { and, asc, desc, eq, isNull, lt, sql } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { uptimeCheck, uptimeIncident, uptimeResult } from '../db/schemas/index.ts'
import { nextState } from './state.ts'

export interface CheckInput {
  name: string
  url: string
  intervalSeconds: number
  timeoutSeconds: number
}

export async function listChecks(): Promise<UptimeCheck[]> {
  return db.select().from(uptimeCheck).orderBy(asc(uptimeCheck.name))
}

export async function getCheck(id: number): Promise<UptimeCheck | undefined> {
  const [row] = await db.select().from(uptimeCheck).where(eq(uptimeCheck.id, id))
  return row
}

export async function createCheck(input: CheckInput): Promise<UptimeCheck> {
  const [row] = await db.insert(uptimeCheck).values(input).returning()
  return row!
}

export async function updateCheck(id: number, input: CheckInput): Promise<UptimeCheck | undefined> {
  const [row] = await db.update(uptimeCheck).set(input).where(eq(uptimeCheck.id, id)).returning()
  return row
}

export async function deleteCheck(id: number): Promise<boolean> {
  const rows = await db.delete(uptimeCheck).where(eq(uptimeCheck.id, id)).returning({ id: uptimeCheck.id })
  return rows.length > 0
}

/**
 * Stores a result and moves the check's state on. A transition closes the running incident
 * and, into degraded or down, opens the next one.
 */
export async function recordResult(checkId: number, result: ProbeResult, at: Date): Promise<{ check: UptimeCheck, transition?: Transition, incident?: UptimeIncident } | undefined> {
  return db.transaction(async (tx) => {
    // Locked: a check edited or run twice at once must not fold the same streak twice.
    const [check] = await tx.select().from(uptimeCheck).where(eq(uptimeCheck.id, checkId)).for('update')
    if (!check)
      return undefined
    await tx.insert(uptimeResult).values({ checkId, ts: at, ...result })
    const { status, statusSince, streakStatus, streak, streakSince } = check
    const { state, transition } = nextState({ status, statusSince, streakStatus, streak, streakSince }, result.status, at)
    const [updated] = await tx.update(uptimeCheck).set({ ...state, lastCheckedAt: at }).where(eq(uptimeCheck.id, checkId)).returning()
    if (!transition)
      return { check: updated! }
    const [closed] = await tx.update(uptimeIncident)
      .set({ endedAt: transition.at })
      .where(and(eq(uptimeIncident.checkId, checkId), isNull(uptimeIncident.endedAt)))
      .returning()
    let incident = closed
    if (transition.to !== 'up')
      [incident] = await tx.insert(uptimeIncident).values({ checkId, status: transition.to, startedAt: transition.at, error: result.error }).returning()
    return { check: updated!, transition, incident }
  })
}

export async function deleteResultsBefore(cutoff: Date): Promise<number> {
  const result = await db.delete(uptimeResult).where(lt(uptimeResult.ts, cutoff))
  await db.delete(uptimeIncident).where(lt(uptimeIncident.endedAt, cutoff))
  return result.rowCount ?? 0
}

const UP = sql`(${uptimeResult.status} <> 'down')::int`

/** Per check: uptime over 24 h and 30 days (degraded counts as up), the average answer time, and the last result. */
export async function checkStats(now = new Date()) {
  const dayAgo = new Date(now.getTime() - 24 * 3600_000)
  const monthAgo = new Date(now.getTime() - 30 * 24 * 3600_000)
  const [stats, latest] = await Promise.all([
    db.select({
      checkId: uptimeResult.checkId,
      uptime24h: sql<number | null>`avg(${UP}) FILTER (WHERE ${uptimeResult.ts} >= ${dayAgo})`.mapWith(v => v === null ? null : Number(v)),
      uptime30d: sql<number>`avg(${UP})`.mapWith(Number),
      avgResponseMs: sql<number | null>`round(avg(${uptimeResult.responseMs}) FILTER (WHERE ${uptimeResult.ts} >= ${dayAgo} AND ${uptimeResult.status} <> 'down'))`.mapWith(v => v === null ? null : Number(v)),
    }).from(uptimeResult).where(sql`${uptimeResult.ts} >= ${monthAgo}`).groupBy(uptimeResult.checkId),
    db.selectDistinctOn([uptimeResult.checkId]).from(uptimeResult).orderBy(uptimeResult.checkId, desc(uptimeResult.ts)),
  ])
  return { stats: new Map(stats.map(s => [s.checkId, s])), latest: new Map(latest.map(r => [r.checkId, r])) }
}

export interface DayBar { day: string, total: number, down: number, degraded: number, outage: Exclude<UptimeStatus, 'up'> | null }

/**
 * Results per local day over the last `days` days (today included), for the uptime bars. `outage` is the worst
 * confirmed incident that day: a lone failed request counts in `down` but doesn't mark the day.
 */
export async function dailyBars(days: number, timeZone: string, checkId?: number): Promise<Map<number, DayBar[]>> {
  const windowStart = sql`(date_trunc('day', now() AT TIME ZONE ${timeZone}) - make_interval(days => ${days - 1})) AT TIME ZONE ${timeZone}`
  const day = sql`date_trunc('day', ${uptimeResult.ts} AT TIME ZONE ${timeZone})`
  const onlyCheck = (column: unknown) => checkId === undefined ? sql`` : sql`AND ${column} = ${checkId}`
  const [results, incidents] = await Promise.all([
    db.execute<{ check_id: number, day: string, total: string, down: string, degraded: string }>(sql`
      SELECT ${uptimeResult.checkId} AS check_id, to_char(${day}, 'YYYY-MM-DD') AS day, count(*) AS total,
        count(*) FILTER (WHERE ${uptimeResult.status} = 'down') AS down,
        count(*) FILTER (WHERE ${uptimeResult.status} = 'degraded') AS degraded
      FROM ${uptimeResult}
      WHERE ${uptimeResult.ts} >= ${windowStart} ${onlyCheck(uptimeResult.checkId)}
      GROUP BY 1, 2`),
    // Every local day an incident overlaps, from its start to its end (or now).
    db.execute<{ check_id: number, day: string, status: 'down' | 'degraded' }>(sql`
      SELECT ${uptimeIncident.checkId} AS check_id, to_char(d, 'YYYY-MM-DD') AS day, ${uptimeIncident.status} AS status
      FROM ${uptimeIncident},
        generate_series(date_trunc('day', ${uptimeIncident.startedAt} AT TIME ZONE ${timeZone}), date_trunc('day', coalesce(${uptimeIncident.endedAt}, now()) AT TIME ZONE ${timeZone}), interval '1 day') AS d
      WHERE coalesce(${uptimeIncident.endedAt}, now()) >= ${windowStart} ${onlyCheck(uptimeIncident.checkId)}`),
  ])
  const outages = new Map<string, 'down' | 'degraded'>()
  for (const row of incidents.rows) {
    const key = `${row.check_id} ${row.day}`
    if (outages.get(key) !== 'down')
      outages.set(key, row.status)
  }
  const out = new Map<number, DayBar[]>()
  for (const row of results.rows) {
    const bars = out.get(row.check_id) ?? []
    bars.push({ day: row.day, total: Number(row.total), down: Number(row.down), degraded: Number(row.degraded), outage: outages.get(`${row.check_id} ${row.day}`) ?? null })
    out.set(row.check_id, bars)
  }
  for (const bars of out.values())
    bars.sort((a, b) => a.day.localeCompare(b.day))
  return out
}

export interface ResponseBucket { start: string, avgMs: number | null, total: number, worst: UptimeStatus }

/** Answer times and outcomes of the last day, in buckets of `bucketMinutes`. */
export async function responseTimes(checkId: number, bucketMinutes: number, now = new Date()): Promise<ResponseBucket[]> {
  const bucket = sql`date_bin(make_interval(mins => ${bucketMinutes}), ${uptimeResult.ts}, timestamptz '2000-01-01')`
  const rows = await db.execute<{ start: Date, avg_ms: string | null, total: string, down: string, degraded: string }>(sql`
    SELECT ${bucket} AS start,
      round(avg(${uptimeResult.responseMs}) FILTER (WHERE ${uptimeResult.status} <> 'down')) AS avg_ms,
      count(*) AS total,
      count(*) FILTER (WHERE ${uptimeResult.status} = 'down') AS down,
      count(*) FILTER (WHERE ${uptimeResult.status} = 'degraded') AS degraded
    FROM ${uptimeResult}
    WHERE ${uptimeResult.checkId} = ${checkId} AND ${uptimeResult.ts} >= ${new Date(now.getTime() - 24 * 3600_000)}
    GROUP BY 1
    ORDER BY 1`)
  return rows.rows.map(row => ({
    start: new Date(row.start).toISOString(),
    avgMs: row.avg_ms === null ? null : Number(row.avg_ms),
    total: Number(row.total),
    worst: Number(row.down) ? 'down' : Number(row.degraded) ? 'degraded' : 'up',
  }))
}

export async function listIncidents(checkId: number, limit: number): Promise<UptimeIncident[]> {
  return db.select().from(uptimeIncident).where(eq(uptimeIncident.checkId, checkId)).orderBy(desc(uptimeIncident.startedAt)).limit(limit)
}
