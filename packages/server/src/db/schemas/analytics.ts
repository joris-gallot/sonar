import { sql } from 'drizzle-orm'
import { bigserial, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

// Created by migrations/20261017210000_create_analytics.ts.
export const site = pgTable('site', {
  id: uuid().primaryKey(),
  name: text().notNull().unique(),
  domains: text().array().notNull().default(sql`'{}'`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const webEvent = pgTable('web_event', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  siteId: uuid('site_id').notNull().references(() => site.id, { onDelete: 'cascade' }),
  ts: timestamp({ withTimezone: true }).notNull().defaultNow(),
  name: text(),
  visitorId: text('visitor_id').notNull(),
  visitId: text('visit_id').notNull(),
  hostname: text(),
  path: text().notNull(),
  query: text(),
  title: text(),
  referrerDomain: text('referrer_domain'),
  referrerPath: text('referrer_path'),
  browser: text(),
  os: text(),
  device: text(),
  country: text(),
  language: text(),
  screen: text(),
  data: jsonb().$type<Record<string, unknown>>(),
}, table => [
  index('web_event_site_ts_idx').on(table.siteId, table.ts),
  index('web_event_site_visitor_ts_idx').on(table.siteId, table.visitorId, table.ts),
])

export type Site = typeof site.$inferSelect
export type WebEvent = typeof webEvent.$inferSelect
