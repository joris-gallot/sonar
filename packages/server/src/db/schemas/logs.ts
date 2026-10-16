import { bigint, index, jsonb, pgTable, primaryKey, smallint, text, timestamp } from 'drizzle-orm/pg-core'

// Partitioned by day on `ts`: the table and its partitions are managed by raw SQL
// (migrations + LogStore.ensurePartitions), this definition is only used for queries.
export const logs = pgTable('logs', {
  id: bigint({ mode: 'number' }).generatedAlwaysAsIdentity(),
  ts: timestamp({ withTimezone: true, mode: 'date' }).notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  host: text().notNull(),
  service: text().notNull(),
  level: smallint().notNull(),
  msg: text().notNull(),
  requestId: text('request_id'),
  attrs: jsonb().$type<Record<string, unknown>>().notNull().default({}),
}, table => [
  primaryKey({ columns: [table.ts, table.id] }),
  index('logs_service_ts_idx').on(table.service, table.ts),
  index('logs_level_ts_idx').on(table.level, table.ts),
])
