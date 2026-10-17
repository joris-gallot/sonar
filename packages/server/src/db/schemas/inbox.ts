import { sql } from 'drizzle-orm'
import { bigint, bigserial, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

// bug and feature are user feedback.
export type InboxKind = 'bug' | 'feature' | 'crash'
export type InboxStatus = 'new' | 'handled' | 'ignored'

export interface KaneoTaskLink {
  id: string
  url: string
}

// Created by migrations/20261017160000_create_inbox.ts.
export const inboxItem = pgTable('inbox_item', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  app: text().notNull(),
  kind: text().$type<InboxKind>().notNull(),
  status: text().$type<InboxStatus>().notNull().default('new'),
  title: text().notNull(),
  fingerprint: text(),
  count: integer().notNull().default(1),
  appVersions: text('app_versions').array().notNull().default(sql`'{}'`),
  kaneoTask: jsonb('kaneo_task').$type<KaneoTaskLink>(),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, table => [
  index('inbox_item_status_last_seen_idx').on(table.status, table.lastSeenAt),
  uniqueIndex('inbox_item_crash_group_idx').on(table.app, table.fingerprint).where(sql`fingerprint IS NOT NULL`),
])

export const inboxReport = pgTable('inbox_report', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  itemId: bigint('item_id', { mode: 'number' }).notNull().references(() => inboxItem.id, { onDelete: 'cascade' }),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  payload: jsonb().$type<Record<string, unknown>>().notNull(),
}, table => [index('inbox_report_item_received_idx').on(table.itemId, table.receivedAt)])

export type InboxItem = typeof inboxItem.$inferSelect
export type InboxReport = typeof inboxReport.$inferSelect
