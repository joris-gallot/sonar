import { doublePrecision, index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

// Created by migrations/20261018150000_create_metrics.ts.
export const hostMetric = pgTable('host_metric', {
  host: text().notNull(),
  ts: timestamp({ withTimezone: true }).notNull(),
  bucketSeconds: integer('bucket_seconds').notNull(),
  cpu: doublePrecision(),
  cores: integer(),
  memoryUsed: doublePrecision('memory_used'),
  memoryTotal: doublePrecision('memory_total'),
  swapUsed: doublePrecision('swap_used'),
  swapTotal: doublePrecision('swap_total'),
  load1: doublePrecision(),
  load5: doublePrecision(),
  load15: doublePrecision(),
  diskUsed: doublePrecision('disk_used'),
  diskTotal: doublePrecision('disk_total'),
  diskRead: doublePrecision('disk_read'),
  diskWrite: doublePrecision('disk_write'),
  netRx: doublePrecision('net_rx'),
  netTx: doublePrecision('net_tx'),
}, table => [
  primaryKey({ columns: [table.host, table.ts] }),
])

export const containerMetric = pgTable('container_metric', {
  host: text().notNull(),
  containerId: text('container_id').notNull(),
  ts: timestamp({ withTimezone: true }).notNull(),
  bucketSeconds: integer('bucket_seconds').notNull(),
  cpu: doublePrecision(),
  memory: doublePrecision(),
}, table => [
  primaryKey({ columns: [table.host, table.containerId, table.ts] }),
  index('container_metric_host_ts_idx').on(table.host, table.ts),
])

export const dockerContainer = pgTable('docker_container', {
  host: text().notNull(),
  containerId: text('container_id').notNull(),
  name: text().notNull(),
  service: text().notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
}, table => [
  primaryKey({ columns: [table.host, table.containerId] }),
])

export type HostMetricRow = typeof hostMetric.$inferInsert
export type ContainerMetricRow = typeof containerMetric.$inferInsert
