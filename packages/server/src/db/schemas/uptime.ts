import { bigserial, index, integer, jsonb, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core'

export type UptimeStatus = 'up' | 'degraded' | 'down'

// Created by migrations/20261018120000_create_uptime.ts.
export const uptimeCheck = pgTable('uptime_check', {
  id: serial().primaryKey(),
  name: text().notNull().unique(),
  url: text().notNull(),
  intervalSeconds: integer('interval_seconds').notNull(),
  timeoutSeconds: integer('timeout_seconds').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  status: text().$type<UptimeStatus | 'pending'>().notNull().default('pending'),
  statusSince: timestamp('status_since', { withTimezone: true }),
  streakStatus: text('streak_status').$type<UptimeStatus>(),
  streak: integer().notNull().default(0),
  streakSince: timestamp('streak_since', { withTimezone: true }),
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
})

export const uptimeResult = pgTable('uptime_result', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  checkId: integer('check_id').notNull().references(() => uptimeCheck.id, { onDelete: 'cascade' }),
  ts: timestamp({ withTimezone: true }).notNull(),
  status: text().$type<UptimeStatus>().notNull(),
  responseMs: integer('response_ms'),
  httpStatus: integer('http_status'),
  error: text(),
  services: jsonb().$type<Record<string, string>>(),
}, table => [
  index('uptime_result_check_ts_idx').on(table.checkId, table.ts),
])

export const uptimeIncident = pgTable('uptime_incident', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  checkId: integer('check_id').notNull().references(() => uptimeCheck.id, { onDelete: 'cascade' }),
  status: text().$type<Exclude<UptimeStatus, 'up'>>().notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  error: text(),
}, table => [
  index('uptime_incident_check_started_idx').on(table.checkId, table.startedAt),
])

export type UptimeCheck = typeof uptimeCheck.$inferSelect
export type UptimeIncident = typeof uptimeIncident.$inferSelect
