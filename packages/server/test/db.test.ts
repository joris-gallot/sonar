import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { db } from '../src/db/index.ts'
import { logger } from '../src/lib/logger.ts'

afterAll(async () => {
  await db.$client.end()
})

describe('database pool', () => {
  it('survives Postgres dropping its idle connections, as on a restart', async () => {
    // Two clients at once, so one stays idle in the pool after the queries.
    await Promise.all([db.execute(sql`SELECT pg_sleep(0.05)`), db.execute(sql`SELECT pg_sleep(0.05)`)])
    const warn = vi.spyOn(logger, 'warn')

    await db.execute(sql`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`)
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.anything(), 'idle database connection lost'))

    const { rows } = await db.execute<{ ok: number }>(sql`SELECT 1 AS ok`)
    expect(rows[0]!.ok).toBe(1)
  })
})
