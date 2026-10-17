import type { SQL } from 'drizzle-orm'
import type { Db } from '../db/index.ts'
import { and, asc, desc, eq, gte, ilike, inArray, lte, sql } from 'drizzle-orm'
import { logs } from '../db/schemas/index.ts'

// pino's numeric scale, so "warn and above" is a plain `level >= 40`.
export const LOG_LEVELS = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 } as const

export type LogLevelName = keyof typeof LOG_LEVELS

export interface LogInput {
  ts: Date
  host: string
  service: string
  level: number
  msg: string
  requestId: string | null
  attrs: Record<string, unknown>
}

export interface LogEntry extends LogInput {
  id: number
  receivedAt: Date
}

export interface LogCursor {
  ts: Date
  id: number
}

export interface LogFilters {
  from: Date
  to: Date
  services?: string[]
  hosts?: string[]
  minLevel?: number
  search?: string
  requestId?: string
}

export interface LogQuery extends LogFilters {
  limit: number
  // Newest first by default.
  order?: 'asc' | 'desc'
  // The page continues strictly after this entry, in the requested order.
  cursor?: LogCursor
}

export interface LogPage {
  entries: LogEntry[]
  nextCursor: LogCursor | null
}

export interface HistogramBucket {
  start: Date
  // Count per pino level (e.g. { 30: 120, 50: 2 }).
  levels: Record<number, number>
}

export interface LogFacets {
  services: string[]
  hosts: string[]
}

// Kept narrow so the backend can move to another engine (e.g. ClickHouse) if volume requires it.
export interface LogStore {
  insert: (entries: LogInput[]) => Promise<LogEntry[]>
  query: (query: LogQuery) => Promise<LogPage>
  count: (filters: LogFilters) => Promise<number>
  // Buckets with no logs are omitted.
  histogram: (filters: LogFilters, bucketMs: number) => Promise<HistogramBucket[]>
  // Services seen on the given hosts, and hosts seen running the given services (all when unset).
  facets: (from: Date, to: Date, selected?: { services?: string[], hosts?: string[] }) => Promise<LogFacets>
  // Creates the daily partitions covering [from, to]. Rows outside existing partitions are rejected.
  ensurePartitions: (from: Date, to: Date) => Promise<void>
  // Drops the daily partitions of days strictly before `day` (UTC) and returns their names.
  dropPartitionsBefore: (day: Date) => Promise<string[]>
}

const DAY_MS = 24 * 60 * 60 * 1000
// Stays far below Postgres' 65535 bind parameters per statement.
const INSERT_CHUNK_SIZE = 1000

const PARTITION_NAME = /^logs_(\d{4})(\d{2})(\d{2})$/

export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

export function partitionName(day: Date): string {
  return `logs_${day.toISOString().slice(0, 10).replaceAll('-', '')}`
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, char => `\\${char}`)
}

function filterConditions(filters: LogFilters): SQL[] {
  const conditions: SQL[] = [gte(logs.ts, filters.from), lte(logs.ts, filters.to)]
  if (filters.services?.length)
    conditions.push(inArray(logs.service, filters.services))
  if (filters.hosts?.length)
    conditions.push(inArray(logs.host, filters.hosts))
  if (filters.minLevel !== undefined)
    conditions.push(gte(logs.level, filters.minLevel))
  if (filters.search)
    conditions.push(ilike(logs.msg, `%${escapeLike(filters.search)}%`))
  if (filters.requestId)
    conditions.push(eq(logs.requestId, filters.requestId))
  return conditions
}

export function createPostgresLogStore(db: Db): LogStore {
  return {
    async insert(entries) {
      const inserted: LogEntry[] = []
      for (let i = 0; i < entries.length; i += INSERT_CHUNK_SIZE)
        inserted.push(...await db.insert(logs).values(entries.slice(i, i + INSERT_CHUNK_SIZE)).returning())
      return inserted
    },

    async query(query) {
      const ascending = query.order === 'asc'
      const conditions = filterConditions(query)
      if (query.cursor) {
        const { ts, id } = query.cursor
        conditions.push(ascending ? sql`(${logs.ts}, ${logs.id}) > (${ts}, ${id})` : sql`(${logs.ts}, ${logs.id}) < (${ts}, ${id})`)
      }

      const direction = ascending ? asc : desc
      // One extra row tells whether another page exists.
      const rows = await db.select().from(logs).where(and(...conditions)).orderBy(direction(logs.ts), direction(logs.id)).limit(query.limit + 1)

      const entries = rows.slice(0, query.limit)
      const last = entries.at(-1)
      return {
        entries,
        nextCursor: rows.length > query.limit && last ? { ts: last.ts, id: last.id } : null,
      }
    },

    async count(filters) {
      const [row] = await db.select({ value: sql<number>`count(*)::int` }).from(logs).where(and(...filterConditions(filters)))
      return row?.value ?? 0
    },

    async histogram(filters, bucketMs) {
      // Buckets are aligned on the range start so the first bar starts exactly at `from`.
      const bucket = sql<Date>`date_bin(${`${bucketMs} milliseconds`}::interval, ${logs.ts}, ${filters.from})`
      const rows = await db
        .select({ start: bucket, level: logs.level, count: sql<number>`count(*)::int` })
        .from(logs)
        .where(and(...filterConditions(filters)))
        // Positional: repeating `bucket` would bind new parameters that Postgres can't match to the select.
        .groupBy(sql`1`, sql`2`)
        .orderBy(sql`1`)

      const buckets = new Map<number, HistogramBucket>()
      for (const row of rows) {
        const start = new Date(row.start)
        const entry = buckets.get(start.getTime()) ?? { start, levels: {} }
        entry.levels[row.level] = row.count
        buckets.set(start.getTime(), entry)
      }
      return [...buckets.values()]
    },

    async facets(from, to, selected = {}) {
      const range = and(gte(logs.ts, from), lte(logs.ts, to))
      const onHosts = selected.hosts?.length ? inArray(logs.host, selected.hosts) : undefined
      const ofServices = selected.services?.length ? inArray(logs.service, selected.services) : undefined
      const [services, hosts] = await Promise.all([
        db.selectDistinct({ value: logs.service }).from(logs).where(and(range, onHosts)).orderBy(logs.service),
        db.selectDistinct({ value: logs.host }).from(logs).where(and(range, ofServices)).orderBy(logs.host),
      ])
      return { services: services.map(r => r.value), hosts: hosts.map(r => r.value) }
    },

    async dropPartitionsBefore(day) {
      const cutoff = startOfUtcDay(day).getTime()
      const { rows } = await db.execute<{ name: string }>(sql`
        SELECT c.relname AS name FROM pg_inherits i
        JOIN pg_class c ON c.oid = i.inhrelid
        WHERE i.inhparent = 'logs'::regclass
      `)
      const expired = rows.map(r => r.name).filter((name) => {
        const match = PARTITION_NAME.exec(name)
        return match && Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) < cutoff
      }).sort()
      // Dropping a partition is instant whatever its size, unlike a DELETE.
      for (const name of expired)
        await db.execute(sql.raw(`DROP TABLE ${name}`))
      return expired
    },

    async ensurePartitions(from, to) {
      for (let day = startOfUtcDay(from); day <= to; day = new Date(day.getTime() + DAY_MS)) {
        const next = new Date(day.getTime() + DAY_MS)
        await db.execute(sql.raw(
          `CREATE TABLE IF NOT EXISTS ${partitionName(day)} PARTITION OF logs `
          + `FOR VALUES FROM ('${day.toISOString()}') TO ('${next.toISOString()}')`,
        ))
      }
    },
  }
}
