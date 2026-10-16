import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { db } from '../src/db/index.ts'
import { logStore } from '../src/logs/index.ts'
import { runLogMaintenance } from '../src/logs/maintenance.ts'
import { LOG_LEVELS } from '../src/logs/store.ts'

// Far from "now" so other test files' partitions are never touched.
const day = (date: string): Date => new Date(`${date}T00:00:00Z`)

async function partitions(): Promise<string[]> {
  const { rows } = await db.execute<{ name: string }>(sql`
    SELECT c.relname AS name FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = 'logs'::regclass AND c.relname LIKE 'logs_2020%'
    ORDER BY 1
  `)
  return rows.map(r => r.name)
}

afterAll(async () => {
  await logStore.dropPartitionsBefore(day('2021-01-01'))
  await db.$client.end()
})

describe('log retention', () => {
  it('drops whole days before the cutoff, with their rows', async () => {
    await logStore.ensurePartitions(day('2020-01-01'), day('2020-01-03'))
    await logStore.insert([
      { ts: new Date('2020-01-01T12:00:00Z'), host: 'apps', service: 'old', level: LOG_LEVELS.info, msg: 'expired', requestId: null, attrs: {} },
      { ts: new Date('2020-01-02T12:00:00Z'), host: 'apps', service: 'old', level: LOG_LEVELS.info, msg: 'kept', requestId: null, attrs: {} },
    ])

    // Any time during Jan 2 means "before Jan 2".
    expect(await logStore.dropPartitionsBefore(new Date('2020-01-02T15:00:00Z'))).toEqual(['logs_20200101'])
    expect(await partitions()).toEqual(['logs_20200102', 'logs_20200103'])

    const { entries } = await logStore.query({ from: day('2020-01-01'), to: day('2020-01-03'), limit: 10 })
    expect(entries.map(e => e.msg)).toEqual(['kept'])
  })

  it('keeps today plus the retention days and prepares the week ahead', async () => {
    await logStore.ensurePartitions(day('2020-01-01'), day('2020-01-10'))

    const dropped = await runLogMaintenance(logStore, new Date('2020-01-10T08:00:00Z'), 3)

    expect(dropped).toEqual(['logs_20200101', 'logs_20200102', 'logs_20200103', 'logs_20200104', 'logs_20200105', 'logs_20200106'])
    expect(await partitions()).toEqual([
      'logs_20200107',
      'logs_20200108',
      'logs_20200109',
      'logs_20200110',
      'logs_20200111',
      'logs_20200112',
      'logs_20200113',
      'logs_20200114',
      'logs_20200115',
      'logs_20200116',
      'logs_20200117',
    ])
  })
})
