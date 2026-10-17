import { sql } from 'drizzle-orm'
import { bigint, bigserial, index, integer, jsonb, pgTable, serial, text, timestamp, unique } from 'drizzle-orm/pg-core'

// Created by migrations/20261017180000_create_errors.ts.
export const errorProject = pgTable('error_project', {
  id: serial().primaryKey(),
  name: text().notNull().unique(),
  publicKey: text('public_key').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export type ErrorIssueStatus = 'unresolved' | 'resolved' | 'ignored'

// Created by migrations/20261017190000_create_error_issues.ts: events with the same fingerprint.
export const errorIssue = pgTable('error_issue', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  projectId: integer('project_id').notNull().references(() => errorProject.id, { onDelete: 'cascade' }),
  fingerprint: text().notNull(),
  status: text().$type<ErrorIssueStatus>().notNull().default('unresolved'),
  title: text().notNull(),
  culprit: text(),
  level: text().notNull(),
  count: integer().notNull().default(1),
  releases: text().array().notNull().default(sql`'{}'`),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
}, table => [
  unique().on(table.projectId, table.fingerprint),
  index('error_issue_status_last_seen_idx').on(table.status, table.lastSeenAt),
])

export const errorEvent = pgTable('error_event', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  projectId: integer('project_id').notNull().references(() => errorProject.id, { onDelete: 'cascade' }),
  issueId: bigint('issue_id', { mode: 'number' }).notNull().references(() => errorIssue.id, { onDelete: 'cascade' }),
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
  index('error_event_issue_received_idx').on(table.issueId, table.receivedAt),
])

export type ErrorProject = typeof errorProject.$inferSelect
export type ErrorEvent = typeof errorEvent.$inferSelect
export type ErrorIssue = typeof errorIssue.$inferSelect
