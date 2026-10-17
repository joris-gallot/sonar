import type { SQL } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { and, asc, count, countDistinct, desc, eq, gt, gte, isNotNull, isNull, lt, sql } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { site, webEvent } from '../db/schemas/index.ts'
import { stripNul } from '../lib/json.ts'

// A visit ends after this much inactivity, like Umami.
const VISIT_TIMEOUT_MS = 30 * 60 * 1000
const SITE_CACHE_MS = 60_000

let sites: { at: number, byId: Map<string, typeof site.$inferSelect> } | undefined

/** Sites rarely change: the ingest reads them from memory, refreshed every minute or on change. */
export async function findSite(id: string) {
  if (!sites || Date.now() - sites.at > SITE_CACHE_MS) {
    const rows = await db.select().from(site)
    sites = { at: Date.now(), byId: new Map(rows.map(r => [r.id, r])) }
  }
  return sites.byId.get(id)
}

export function forgetSites(): void {
  sites = undefined
}

export async function listSites() {
  return db.select().from(site).orderBy(site.name)
}

export async function createSite(input: { id?: string, name: string, domains: string[] }) {
  const [row] = await db.insert(site).values({ id: input.id ?? randomUUID(), name: input.name, domains: input.domains }).returning()
  forgetSites()
  return row!
}

export async function updateSite(id: string, input: { name: string, domains: string[] }) {
  const [row] = await db.update(site).set(input).where(eq(site.id, id)).returning()
  forgetSites()
  return row
}

export async function deleteSite(id: string): Promise<boolean> {
  const deleted = await db.delete(site).where(eq(site.id, id)).returning({ id: site.id })
  forgetSites()
  return deleted.length > 0
}

export async function deleteWebEventsBefore(cutoff: Date): Promise<number> {
  const result = await db.delete(webEvent).where(lt(webEvent.ts, cutoff))
  return result.rowCount ?? 0
}

export type NewWebEvent = Omit<typeof webEvent.$inferInsert, 'id' | 'visitId'>

/** Stores an event in the visitor's current visit, or opens a new one after 30 minutes of inactivity. */
export async function recordWebEvent(event: NewWebEvent): Promise<void> {
  const ts = event.ts ?? new Date()
  const [last] = await db.select({ visitId: webEvent.visitId }).from(webEvent).where(and(eq(webEvent.siteId, event.siteId), eq(webEvent.visitorId, event.visitorId), gt(webEvent.ts, new Date(ts.getTime() - VISIT_TIMEOUT_MS)))).orderBy(desc(webEvent.ts)).limit(1)
  await db.insert(webEvent).values(stripNul({ ...event, ts, visitId: last?.visitId ?? randomUUID() }))
}

export interface Range {
  siteId: string
  from: Date
  to: Date
}

const inRange = (r: Range): SQL => and(eq(webEvent.siteId, r.siteId), gte(webEvent.ts, r.from), lt(webEvent.ts, r.to))!

/** Visitors, visits, pageviews, bounce rate and average visit duration, as Umami's overview. */
export async function summary(r: Range) {
  const visits = db.select({
    visitId: webEvent.visitId,
    hits: count().as('hits'),
    seconds: sql<number>`extract(epoch FROM max(${webEvent.ts}) - min(${webEvent.ts}))`.as('seconds'),
  }).from(webEvent).where(inRange(r)).groupBy(webEvent.visitId).as('visits')
  const [[totals], [perVisit]] = await Promise.all([
    db.select({
      visitors: countDistinct(webEvent.visitorId),
      visits: countDistinct(webEvent.visitId),
      pageviews: sql<number>`count(*) FILTER (WHERE ${webEvent.name} IS NULL)`.mapWith(Number),
      events: sql<number>`count(*) FILTER (WHERE ${webEvent.name} IS NOT NULL)`.mapWith(Number),
    }).from(webEvent).where(inRange(r)),
    db.select({
      bounces: sql<number>`count(*) FILTER (WHERE ${visits.hits} = 1)`.mapWith(Number),
      seconds: sql<number>`coalesce(sum(${visits.seconds}), 0)`.mapWith(Number),
    }).from(visits),
  ])
  const visitCount = totals!.visits
  return {
    ...totals!,
    bounceRate: visitCount ? perVisit!.bounces / visitCount : 0,
    visitDuration: visitCount ? perVisit!.seconds / visitCount : 0,
  }
}

export type BucketUnit = 'hour' | 'day'

/** Pageviews (or events) and visitors per hour or day, cut in the viewer's time zone. */
export async function series(r: Range, unit: BucketUnit, timeZone: string, kind: 'pageviews' | 'events') {
  const bucket = sql<string>`date_trunc(${unit}, ${webEvent.ts} AT TIME ZONE ${timeZone}) AT TIME ZONE ${timeZone}`
  return db.select({
    start: bucket.mapWith(v => new Date(v as string)),
    count: count(),
    visitors: countDistinct(webEvent.visitorId),
  }).from(webEvent).where(and(inRange(r), kind === 'pageviews' ? isNull(webEvent.name) : isNotNull(webEvent.name))).groupBy(sql`1`).orderBy(sql`1`)
}

export const DIMENSIONS = {
  path: webEvent.path,
  referrer: webEvent.referrerDomain,
  browser: webEvent.browser,
  os: webEvent.os,
  device: webEvent.device,
  country: webEvent.country,
  language: webEvent.language,
  hostname: webEvent.hostname,
  event: webEvent.name,
} as const

export type Dimension = keyof typeof DIMENSIONS

/** Top values of a dimension with their visitors and hits; pages count pageviews, events count events. */
export async function breakdown(r: Range, dimension: Dimension, limit: number) {
  const column = DIMENSIONS[dimension]
  const kind = dimension === 'event' ? isNotNull(webEvent.name) : dimension === 'path' ? isNull(webEvent.name) : undefined
  return db.select({ value: column, visitors: countDistinct(webEvent.visitorId), count: count() })
    .from(webEvent)
    .where(and(inRange(r), kind))
    .groupBy(column)
    .orderBy(desc(countDistinct(webEvent.visitorId)), desc(count()), asc(column))
    .limit(limit)
}

/** The properties sent with an event, and for one property its values, most frequent first. */
export async function eventProperties(r: Range, name: string, property: string | undefined, limit: number) {
  const where = and(inRange(r), eq(webEvent.name, name))
  if (property === undefined) {
    const rows = await db.select({ property: sql<string>`jsonb_object_keys(${webEvent.data})`.as('property') }).from(webEvent).where(and(where, isNotNull(webEvent.data)))
    const counts = new Map<string, number>()
    for (const row of rows)
      counts.set(row.property, (counts.get(row.property) ?? 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([value, count]) => ({ value, count, visitors: 0 }))
  }
  const value = sql<string>`${webEvent.data} ->> ${property}`
  return db.select({ value, count: count(), visitors: countDistinct(webEvent.visitorId) }).from(webEvent).where(and(where, sql`${webEvent.data} ? ${property}`)).groupBy(sql`1`).orderBy(desc(count())).limit(limit)
}
