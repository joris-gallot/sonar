import type { LogInput } from '../src/logs/store.ts'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { db } from '../src/db/index.ts'
import { createPostgresLogStore, LOG_LEVELS, partitionName } from '../src/logs/store.ts'

const store = createPostgresLogStore(db)

const DAY = new Date('2026-10-16T00:00:00Z')
const at = (time: string): Date => new Date(`2026-10-16T${time}Z`)

function log(overrides: Partial<LogInput> = {}): LogInput {
  return {
    ts: at('12:00:00'),
    host: 'apps',
    service: 'reviu-backend',
    level: LOG_LEVELS.info,
    msg: 'request completed',
    requestId: null,
    attrs: {},
    ...overrides,
  }
}

beforeAll(async () => {
  await store.ensurePartitions(DAY, DAY)
})

beforeEach(async () => {
  await db.execute(sql`TRUNCATE logs`)
})

afterAll(async () => {
  await db.$client.end()
})

describe('ensurePartitions', () => {
  it('creates one partition per UTC day and is idempotent', async () => {
    await store.ensurePartitions(new Date('2026-10-17T23:00:00Z'), new Date('2026-10-18T01:00:00Z'))
    await store.ensurePartitions(new Date('2026-10-17T00:00:00Z'), new Date('2026-10-18T00:00:00Z'))

    const { rows } = await db.execute<{ name: string }>(sql`
      SELECT c.relname AS name FROM pg_inherits i
      JOIN pg_class c ON c.oid = i.inhrelid
      JOIN pg_class p ON p.oid = i.inhparent
      WHERE p.relname = 'logs' AND c.relkind = 'r'
      ORDER BY 1
    `)
    // Other test files may have created partitions around "now": only check the ones created here.
    expect(rows.map(r => r.name)).toEqual(expect.arrayContaining([partitionName(DAY), 'logs_20261017', 'logs_20261018']))
  })

  it('rejects rows outside existing partitions', async () => {
    await expect(store.insert([log({ ts: new Date('2020-01-01T00:00:00Z') })])).rejects.toThrow()
  })
})

describe('query', () => {
  const range = { from: DAY, to: at('23:59:59'), limit: 50 }

  it('returns entries newest first with their attrs', async () => {
    await store.insert([
      log({ ts: at('10:00:00'), msg: 'first', attrs: { userId: 'u1' } }),
      log({ ts: at('11:00:00'), msg: 'second' }),
    ])

    const { entries, nextCursor } = await store.query(range)
    expect(entries.map(e => e.msg)).toEqual(['second', 'first'])
    expect(entries[1]?.attrs).toEqual({ userId: 'u1' })
    expect(nextCursor).toBeNull()
  })

  it('filters by service, host, minimum level and request id', async () => {
    await store.insert([
      log({ msg: 'kept', service: 'kinora-server', host: 'apps', level: LOG_LEVELS.error, requestId: 'req-1' }),
      log({ msg: 'other service', service: 'reviu-backend', level: LOG_LEVELS.error, requestId: 'req-1' }),
      log({ msg: 'other host', service: 'kinora-server', host: 'ops', level: LOG_LEVELS.error, requestId: 'req-1' }),
      log({ msg: 'too low', service: 'kinora-server', level: LOG_LEVELS.info, requestId: 'req-1' }),
      log({ msg: 'other request', service: 'kinora-server', level: LOG_LEVELS.error, requestId: 'req-2' }),
    ])

    const { entries } = await store.query({
      ...range,
      services: ['kinora-server'],
      hosts: ['apps'],
      minLevel: LOG_LEVELS.warn,
      requestId: 'req-1',
    })
    expect(entries.map(e => e.msg)).toEqual(['kept'])
  })

  it('searches messages case-insensitively and treats LIKE wildcards literally', async () => {
    await store.insert([
      log({ msg: 'Payment FAILED for order 42' }),
      log({ msg: 'disk 100% full' }),
      log({ msg: 'disk 1000 bytes' }),
    ])

    expect((await store.query({ ...range, search: 'payment failed' })).entries).toHaveLength(1)
    expect((await store.query({ ...range, search: '100%' })).entries.map(e => e.msg)).toEqual(['disk 100% full'])
  })

  it('excludes entries outside the time range', async () => {
    await store.insert([log({ ts: at('08:00:00'), msg: 'before' }), log({ ts: at('09:30:00'), msg: 'inside' })])

    const { entries } = await store.query({ ...range, from: at('09:00:00'), to: at('10:00:00') })
    expect(entries.map(e => e.msg)).toEqual(['inside'])
  })

  it('paginates with a cursor, including entries sharing a timestamp', async () => {
    const sameTs = at('12:00:00')
    await store.insert(Array.from({ length: 5 }, (_, i) => log({ ts: sameTs, msg: `log ${i}` })))

    const first = await store.query({ ...range, limit: 2 })
    const second = await store.query({ ...range, limit: 2, cursor: first.nextCursor! })
    const third = await store.query({ ...range, limit: 2, cursor: second.nextCursor! })

    const seen = [...first.entries, ...second.entries, ...third.entries].map(e => e.msg)
    expect(seen).toHaveLength(5)
    expect(new Set(seen).size).toBe(5)
    expect(third.nextCursor).toBeNull()
  })
})
