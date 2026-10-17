import type { InboxItem } from '../db/schemas/index.ts'
import type { CrashInput, FeedbackInput } from './payloads.ts'
import { and, desc, eq, getTableColumns, inArray, notInArray, sql } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { inboxItem, inboxReport } from '../db/schemas/index.ts'
import { crashFingerprint, singleLine } from './payloads.ts'

const TITLE_MAX_CHARS = 180
// A crash hit thousands of times stays one item; its latest reports are enough to debug it.
const MAX_REPORTS_PER_ITEM = 50

/** What happened to a crash report: a new group, a repeat, or a handled crash coming back. */
export type CrashOutcome = 'new' | 'repeat' | 'reopened'

export async function recordFeedback(app: string, input: FeedbackInput): Promise<InboxItem> {
  return db.transaction(async (tx) => {
    const [item] = await tx.insert(inboxItem).values({
      app,
      kind: input.type,
      title: singleLine(input.title, TITLE_MAX_CHARS),
      appVersions: input.appVersion ? [input.appVersion] : [],
    }).returning()
    await tx.insert(inboxReport).values({ itemId: item!.id, payload: input })
    return item!
  })
}

export async function recordCrash(app: string, input: CrashInput): Promise<{ item: InboxItem, outcome: CrashOutcome }> {
  const fingerprint = crashFingerprint(input)
  const versions = input.appVersion ? [input.appVersion] : []
  return db.transaction(async (tx) => {
    // Locks an existing group, so a concurrent report waits and sees its updated status.
    const [previous] = await tx.select({ status: inboxItem.status }).from(inboxItem).where(and(eq(inboxItem.app, app), eq(inboxItem.fingerprint, fingerprint))).for('update')
    const [item] = await tx.insert(inboxItem).values({
      app,
      kind: 'crash',
      title: singleLine(input.message, TITLE_MAX_CHARS),
      fingerprint,
      appVersions: versions,
    }).onConflictDoUpdate({
      target: [inboxItem.app, inboxItem.fingerprint],
      targetWhere: sql`fingerprint IS NOT NULL`,
      set: {
        count: sql`${inboxItem.count} + 1`,
        lastSeenAt: sql`now()`,
        // A crash marked handled that happens again is a regression.
        status: sql`CASE WHEN ${inboxItem.status} = 'handled' THEN 'new' ELSE ${inboxItem.status} END`,
        appVersions: input.appVersion
          ? sql`(SELECT array_agg(DISTINCT v ORDER BY v) FROM unnest(array_append(${inboxItem.appVersions}, ${input.appVersion}::text)) AS v)`
          : sql`${inboxItem.appVersions}`,
      },
    // Two first reports racing both miss `previous`; only the one that inserted is new.
    }).returning({ ...getTableColumns(inboxItem), inserted: sql<boolean>`xmax = 0` })

    await tx.insert(inboxReport).values({ itemId: item!.id, payload: input })
    if (item!.count > MAX_REPORTS_PER_ITEM) {
      const kept = tx.select({ id: inboxReport.id }).from(inboxReport).where(eq(inboxReport.itemId, item!.id)).orderBy(desc(inboxReport.id)).limit(MAX_REPORTS_PER_ITEM)
      await tx.delete(inboxReport).where(and(eq(inboxReport.itemId, item!.id), notInArray(inboxReport.id, kept)))
    }

    const { inserted, ...group } = item!
    const outcome: CrashOutcome = inserted ? 'new' : previous?.status === 'handled' ? 'reopened' : 'repeat'
    return { item: group, outcome }
  })
}

export interface InboxQuery {
  statuses?: InboxItem['status'][]
  apps?: string[]
  kinds?: InboxItem['kind'][]
  limit: number
}

export async function listItems(query: InboxQuery): Promise<InboxItem[]> {
  return db.select().from(inboxItem).where(and(
    query.statuses?.length ? inArray(inboxItem.status, query.statuses) : undefined,
    query.apps?.length ? inArray(inboxItem.app, query.apps) : undefined,
    query.kinds?.length ? inArray(inboxItem.kind, query.kinds) : undefined,
  )).orderBy(desc(inboxItem.lastSeenAt), desc(inboxItem.id)).limit(query.limit)
}

/** Items per status, and the apps that sent any, for the inbox filters. */
export async function inboxSummary() {
  const [counts, apps] = await Promise.all([
    db.select({ status: inboxItem.status, count: sql<number>`count(*)::int` }).from(inboxItem).groupBy(inboxItem.status),
    db.selectDistinct({ app: inboxItem.app }).from(inboxItem).orderBy(inboxItem.app),
  ])
  const byStatus = { new: 0, handled: 0, ignored: 0 }
  for (const row of counts)
    byStatus[row.status] = row.count
  return { counts: byStatus, apps: apps.map(a => a.app) }
}

export async function getItem(id: number, reportLimit: number) {
  const [item] = await db.select().from(inboxItem).where(eq(inboxItem.id, id))
  if (!item)
    return undefined
  const reports = await db.select().from(inboxReport).where(eq(inboxReport.itemId, id)).orderBy(desc(inboxReport.id)).limit(reportLimit)
  return { item, reports }
}

export async function updateItem(id: number, values: Partial<Pick<InboxItem, 'status' | 'kaneoTask'>>): Promise<InboxItem | undefined> {
  const [item] = await db.update(inboxItem).set(values).where(eq(inboxItem.id, id)).returning()
  return item
}
