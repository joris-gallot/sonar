import type { LiveFilters } from '../../logs/live.ts'
import { bigserial, boolean, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

export const setting = pgTable('setting', {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
})

export type MetricName = 'cpu' | 'memory' | 'disk' | 'silent'

export const alertRule = pgTable('alert_rule', {
  id: text().primaryKey(),
  name: text().notNull(),
  enabled: boolean().notNull().default(true),
  kind: text().$type<'threshold' | 'silence' | 'metric'>().notNull(),
  // What a `metric` rule watches; its `threshold` is then a percentage (unused for `silent`).
  metric: text().$type<MetricName>(),
  filters: jsonb().$type<LiveFilters>().notNull().default({}),
  threshold: integer().notNull().default(1),
  windowMinutes: integer('window_minutes').notNull(),
  cooldownMinutes: integer('cooldown_minutes').notNull().default(0),
  lastFiredAt: timestamp('last_fired_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
})

export interface AlertSample {
  logId: number
  ts: string
  service: string
  host: string
  level: number
  msg: string
}

export const alertEvent = pgTable('alert_event', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  ruleId: text('rule_id').references(() => alertRule.id, { onDelete: 'set null' }),
  ruleName: text('rule_name').notNull(),
  kind: text().$type<'threshold' | 'silence' | 'recovery' | 'metric'>().notNull(),
  firedAt: timestamp('fired_at', { withTimezone: true }).notNull().defaultNow(),
  summary: text().notNull(),
  sample: jsonb().$type<AlertSample>(),
  delivered: boolean().notNull(),
  error: text(),
})
