import type { ErrorIssue, ErrorIssueStatus } from '../db/schemas/index.ts'
import type { NewErrorEvent } from './normalize.ts'
import { randomBytes } from 'node:crypto'
import { and, count, desc, eq, getTableColumns, gte, ilike, inArray, lt, max, sql } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { errorEvent, errorIssue, errorProject } from '../db/schemas/index.ts'
import { stripNul } from '../lib/json.ts'
import { eventFingerprint } from './fingerprint.ts'

export async function findProject(id: number) {
  const [project] = await db.select().from(errorProject).where(eq(errorProject.id, id))
  return project
}

export async function createProject(name: string) {
  const [project] = await db.insert(errorProject).values({ name, publicKey: randomBytes(16).toString('hex') }).returning()
  return project!
}

export async function deleteProject(id: number): Promise<boolean> {
  const deleted = await db.delete(errorProject).where(eq(errorProject.id, id)).returning({ id: errorProject.id })
  return deleted.length > 0
}

/** Projects with how many events they received and when the last one came in. */
export async function listProjects() {
  return db.select({
    id: errorProject.id,
    name: errorProject.name,
    publicKey: errorProject.publicKey,
    createdAt: errorProject.createdAt,
    eventCount: count(errorEvent.id),
    lastEventAt: max(errorEvent.receivedAt),
  }).from(errorProject).leftJoin(errorEvent, eq(errorEvent.projectId, errorProject.id)).groupBy(errorProject.id).orderBy(errorProject.name)
}

/** What an event did to its issue: opened it, added to it, or brought a resolved one back. */
export type IssueOutcome = 'new' | 'repeat' | 'regression'

/** Stores an event in its issue. Undefined for a retried envelope (same project and event id), stored once. */
export async function recordEvent(row: NewErrorEvent): Promise<{ issue: ErrorIssue, outcome: IssueOutcome } | undefined> {
  const event = stripNul(row)
  const fingerprint = eventFingerprint(event.payload)
  const release = event.release ?? undefined
  return db.transaction(async (tx) => {
    const [duplicate] = await tx.select({ id: errorEvent.id }).from(errorEvent).where(and(eq(errorEvent.projectId, event.projectId), eq(errorEvent.eventId, event.eventId)))
    if (duplicate)
      return undefined

    // Locks an existing issue, so a concurrent event waits and sees its updated status.
    const [previous] = await tx.select({ status: errorIssue.status }).from(errorIssue).where(and(eq(errorIssue.projectId, event.projectId), eq(errorIssue.fingerprint, fingerprint))).for('update')
    const [issue] = await tx.insert(errorIssue).values({
      projectId: event.projectId,
      fingerprint,
      title: event.title,
      culprit: event.culprit,
      level: event.level,
      releases: release ? [release] : [],
    }).onConflictDoUpdate({
      target: [errorIssue.projectId, errorIssue.fingerprint],
      set: {
        count: sql`${errorIssue.count} + 1`,
        lastSeenAt: sql`now()`,
        // A resolved issue that happens again is a regression.
        status: sql`CASE WHEN ${errorIssue.status} = 'resolved' THEN 'unresolved' ELSE ${errorIssue.status} END`,
        resolvedAt: sql`CASE WHEN ${errorIssue.status} = 'resolved' THEN NULL ELSE ${errorIssue.resolvedAt} END`,
        releases: release
          ? sql`(SELECT array_agg(DISTINCT r ORDER BY r) FROM unnest(array_append(${errorIssue.releases}, ${release}::text)) AS r)`
          : sql`${errorIssue.releases}`,
      },
    // Two first events racing both miss `previous`; only the one that inserted is new.
    }).returning({ ...getTableColumns(errorIssue), inserted: sql<boolean>`xmax = 0` })

    await tx.insert(errorEvent).values({ ...event, issueId: issue!.id })
    const { inserted, ...rest } = issue!
    const outcome: IssueOutcome = inserted ? 'new' : previous?.status === 'resolved' ? 'regression' : 'repeat'
    return { issue: rest, outcome }
  })
}

export interface IssueQuery {
  projectIds?: number[]
  statuses?: ErrorIssueStatus[]
  search?: string
  limit: number
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, char => `\\${char}`)
}

export async function listIssues(query: IssueQuery) {
  return db.select({ ...getTableColumns(errorIssue), projectName: errorProject.name }).from(errorIssue).innerJoin(errorProject, eq(errorProject.id, errorIssue.projectId)).where(and(
    query.projectIds?.length ? inArray(errorIssue.projectId, query.projectIds) : undefined,
    query.statuses?.length ? inArray(errorIssue.status, query.statuses) : undefined,
    query.search ? ilike(errorIssue.title, `%${escapeLike(query.search)}%`) : undefined,
  )).orderBy(desc(errorIssue.lastSeenAt), desc(errorIssue.id)).limit(query.limit)
}

export async function issueCounts() {
  const rows = await db.select({ status: errorIssue.status, count: sql<number>`count(*)::int` }).from(errorIssue).groupBy(errorIssue.status)
  const counts = { unresolved: 0, resolved: 0, ignored: 0 }
  for (const row of rows)
    counts[row.status] = row.count
  return counts
}

const DAY_MS = 24 * 60 * 60 * 1000

/** The issue, its latest events, and events per UTC day over the last two weeks. */
export async function getIssue(id: number, eventLimit: number) {
  const [issue] = await db.select({ ...getTableColumns(errorIssue), projectName: errorProject.name }).from(errorIssue).innerJoin(errorProject, eq(errorProject.id, errorIssue.projectId)).where(eq(errorIssue.id, id))
  if (!issue)
    return undefined
  const since = new Date(Date.now() - 13 * DAY_MS)
  since.setUTCHours(0, 0, 0, 0)
  const [events, daily] = await Promise.all([
    db.select({
      id: errorEvent.id,
      eventId: errorEvent.eventId,
      receivedAt: errorEvent.receivedAt,
      release: errorEvent.release,
      environment: errorEvent.environment,
      requestId: errorEvent.requestId,
    }).from(errorEvent).where(eq(errorEvent.issueId, id)).orderBy(desc(errorEvent.receivedAt)).limit(eventLimit),
    db.select({ day: sql<string>`to_char(date_trunc('day', ${errorEvent.receivedAt} AT TIME ZONE 'UTC'), 'YYYY-MM-DD')`, count: sql<number>`count(*)::int` })
      .from(errorEvent)
      .where(and(eq(errorEvent.issueId, id), gte(errorEvent.receivedAt, since)))
      .groupBy(sql`1`)
      .orderBy(sql`1`),
  ])
  return { issue, events, daily }
}

export async function setIssueStatus(id: number, status: ErrorIssueStatus) {
  const [issue] = await db.update(errorIssue)
    .set({ status, resolvedAt: status === 'resolved' ? new Date() : null })
    .where(eq(errorIssue.id, id))
    .returning()
  return issue
}

export async function listEvents(projectId: number | undefined, limit: number) {
  return db.select({
    id: errorEvent.id,
    projectId: errorEvent.projectId,
    eventId: errorEvent.eventId,
    receivedAt: errorEvent.receivedAt,
    ts: errorEvent.ts,
    level: errorEvent.level,
    title: errorEvent.title,
    culprit: errorEvent.culprit,
    release: errorEvent.release,
    environment: errorEvent.environment,
    requestId: errorEvent.requestId,
  }).from(errorEvent).where(projectId === undefined ? undefined : eq(errorEvent.projectId, projectId)).orderBy(desc(errorEvent.receivedAt)).limit(limit)
}

export async function getEvent(id: number) {
  const [event] = await db.select().from(errorEvent).where(eq(errorEvent.id, id))
  return event
}

/** Deletes events older than `cutoff`, and the issues not seen since (an issue outlives its old events otherwise). */
export async function deleteEventsBefore(cutoff: Date): Promise<number> {
  const result = await db.delete(errorEvent).where(lt(errorEvent.receivedAt, cutoff))
  await db.delete(errorIssue).where(lt(errorIssue.lastSeenAt, cutoff))
  return result.rowCount ?? 0
}
