import type { SQL } from 'drizzle-orm'
import type { Db } from '../db/index.ts'
import { and, desc, eq, gte, ilike, inArray, lte, sql } from 'drizzle-orm'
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

export interface LogQuery {
  from: Date
  to: Date
  services?: string[]
  hosts?: string[]
  minLevel?: number
  search?: string
  requestId?: string
  limit: number
  // Newest first: the page continues strictly after (older than) this entry.
  cursor?: LogCursor
}

export interface LogPage {
  entries: LogEntry[]
  nextCursor: LogCursor | null
}

// Kept narrow so the backend can move to another engine (e.g. ClickHouse) if volume requires it.
export interface LogStore {
  insert: (entries: LogInput[]) => Promise<void>
  query: (query: LogQuery) => Promise<LogPage>
  // Creates the daily partitions covering [from, to]. Rows outside existing partitions are rejected.
  ensurePartitions: (from: Date, to: Date) => Promise<void>
}

const DAY_MS = 24 * 60 * 60 * 1000
// Stays far below Postgres' 65535 bind parameters per statement.
const INSERT_CHUNK_SIZE = 1000

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

export function partitionName(day: Date): string {
  return `logs_${day.toISOString().slice(0, 10).replaceAll('-', '')}`
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, char => `\\${char}`)
}

export function createPostgresLogStore(db: Db): LogStore {
  return {
    async insert(entries) {
      for (let i = 0; i < entries.length; i += INSERT_CHUNK_SIZE)
        await db.insert(logs).values(entries.slice(i, i + INSERT_CHUNK_SIZE))
    },

    async query(query) {
      const conditions: SQL[] = [gte(logs.ts, query.from), lte(logs.ts, query.to)]
      if (query.services?.length)
        conditions.push(inArray(logs.service, query.services))
      if (query.hosts?.length)
        conditions.push(inArray(logs.host, query.hosts))
      if (query.minLevel !== undefined)
        conditions.push(gte(logs.level, query.minLevel))
      if (query.search)
        conditions.push(ilike(logs.msg, `%${escapeLike(query.search)}%`))
      if (query.requestId)
        conditions.push(eq(logs.requestId, query.requestId))
      if (query.cursor) {
        const { ts, id } = query.cursor
        conditions.push(sql`(${logs.ts}, ${logs.id}) < (${ts}, ${id})`)
      }

      // One extra row tells whether another page exists.
      const rows = await db.select().from(logs).where(and(...conditions)).orderBy(desc(logs.ts), desc(logs.id)).limit(query.limit + 1)

      const entries = rows.slice(0, query.limit)
      const last = entries.at(-1)
      return {
        entries,
        nextCursor: rows.length > query.limit && last ? { ts: last.ts, id: last.id } : null,
      }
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
