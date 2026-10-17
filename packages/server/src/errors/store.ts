import type { NewErrorEvent } from './normalize.ts'
import { randomBytes } from 'node:crypto'
import { count, desc, eq, lt, max } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { errorEvent, errorProject } from '../db/schemas/index.ts'
import { stripNul } from '../lib/json.ts'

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

/** Stores new events; a retried envelope (same project and event id) is ignored. Returns how many were new. */
export async function insertEvents(events: NewErrorEvent[]): Promise<number> {
  if (events.length === 0)
    return 0
  const inserted = await db.insert(errorEvent).values(events.map(stripNul)).onConflictDoNothing().returning({ id: errorEvent.id })
  return inserted.length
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

export async function deleteEventsBefore(cutoff: Date): Promise<number> {
  const result = await db.delete(errorEvent).where(lt(errorEvent.receivedAt, cutoff))
  return result.rowCount ?? 0
}
