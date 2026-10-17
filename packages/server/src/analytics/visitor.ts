import { createHash, randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { setting } from '../db/schemas/index.ts'

const SALT_KEY = 'analytics_salt'

let current: { day: string, salt: string } | undefined

/**
 * A random salt per UTC day, kept in the database so restarts don't split a day's visitors. Old salts are
 * dropped: the same person gets a new, unlinkable id every day (no cookie, nothing stored on the device).
 */
async function dailySalt(day: string): Promise<string> {
  if (current?.day === day)
    return current.salt
  const [row] = await db.select().from(setting).where(eq(setting.key, SALT_KEY))
  const stored = row?.value as { day: string, salt: string } | undefined
  if (stored?.day === day) {
    current = stored
    return stored.salt
  }
  const fresh = { day, salt: randomBytes(32).toString('hex') }
  await db.insert(setting).values({ key: SALT_KEY, value: fresh }).onConflictDoUpdate({ target: setting.key, set: { value: fresh, updatedAt: new Date() } })
  current = fresh
  return fresh.salt
}

export async function visitorId(siteId: string, ip: string, userAgent: string, now: Date): Promise<string> {
  const salt = await dailySalt(now.toISOString().slice(0, 10))
  return createHash('sha256').update(`${salt}\n${siteId}\n${ip}\n${userAgent}`).digest('hex').slice(0, 32)
}
