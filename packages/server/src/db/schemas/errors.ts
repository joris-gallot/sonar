import { bigserial, index, integer, jsonb, pgTable, serial, text, timestamp, unique } from 'drizzle-orm/pg-core'

// Created by migrations/20261017180000_create_errors.ts.
export const errorProject = pgTable('error_project', {
  id: serial().primaryKey(),
  name: text().notNull().unique(),
  publicKey: text('public_key').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const errorEvent = pgTable('error_event', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  projectId: integer('project_id').notNull().references(() => errorProject.id, { onDelete: 'cascade' }),
  eventId: text('event_id').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  ts: timestamp({ withTimezone: true }).notNull(),
  level: text().notNull(),
  title: text().notNull(),
  culprit: text(),
  platform: text(),
  release: text(),
  environment: text(),
  transaction: text(),
  requestId: text('request_id'),
  traceId: text('trace_id'),
  tags: jsonb().$type<Record<string, string>>().notNull().default({}),
  payload: jsonb().$type<Record<string, unknown>>().notNull(),
}, table => [
  unique().on(table.projectId, table.eventId),
  index('error_event_project_received_idx').on(table.projectId, table.receivedAt),
  index('error_event_received_idx').on(table.receivedAt),
  index('error_event_request_idx').on(table.requestId),
])

export type ErrorProject = typeof errorProject.$inferSelect
export type ErrorEvent = typeof errorEvent.$inferSelect
