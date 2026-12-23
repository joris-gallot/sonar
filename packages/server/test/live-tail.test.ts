import type { LogEntry } from '../src/logs/store.ts'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { app } from '../src/app.ts'
import { db } from '../src/db/index.ts'
import { logStore } from '../src/logs/index.ts'
import { logBus, matchesFilters } from '../src/logs/live.ts'
import { LOG_LEVELS } from '../src/logs/store.ts'
import { sessionCookie } from './auth-helpers.ts'

const DAY_MS = 24 * 60 * 60 * 1000

function entry(overrides: Partial<LogEntry> = {}): LogEntry {
  return { id: 1, ts: new Date(), receivedAt: new Date(), host: 'apps', service: 'reviu-backend', level: LOG_LEVELS.info, msg: 'GET /api/repos 200', requestId: 'req-1', attrs: {}, ...overrides }
}

beforeAll(async () => {
  await logStore.ensurePartitions(new Date(Date.now() - DAY_MS), new Date(Date.now() + DAY_MS))
})

afterAll(async () => {
  await db.$client.end()
})

describe('matchesFilters', () => {
  it('matches like the SQL filters', () => {
    expect(matchesFilters(entry(), {})).toBe(true)
    expect(matchesFilters(entry(), { services: ['kinora-server'] })).toBe(false)
    expect(matchesFilters(entry(), { hosts: ['apps', 'ops'] })).toBe(true)
    expect(matchesFilters(entry(), { minLevel: LOG_LEVELS.warn })).toBe(false)
    expect(matchesFilters(entry(), { search: 'api/REPOS' })).toBe(true)
    expect(matchesFilters(entry(), { requestId: 'req-2' })).toBe(false)
  })
})

/** Reads SSE frames until one with the given event arrives. */
async function nextEvent(reader: ReadableStreamDefaultReader<Uint8Array>, event: string): Promise<string> {
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done)
      throw new Error(`stream ended before "${event}"`)
    buffer += decoder.decode(value, { stream: true })
    const frame = buffer.split('\n\n').find(f => f.startsWith(`event: ${event}\n`))
    if (frame)
      return frame.split('\n').find(line => line.startsWith('data: '))?.slice('data: '.length) ?? ''
  }
}

describe('live tail endpoint', () => {
  it('streams newly ingested logs that match the filters', async () => {
    const controller = new AbortController()
    const res = await app.request('/api/logs/tail?minLevel=40', { signal: controller.signal, headers: { cookie: await sessionCookie() } })
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    const reader = res.body!.getReader()
    await nextEvent(reader, 'ready')

    const batch = [
      { message: '{"level":30,"msg":"routine"}', timestamp: new Date().toISOString(), container_name: '/kinora' },
      { message: '{"level":50,"msg":"boom"}', timestamp: new Date().toISOString(), container_name: '/kinora' },
    ]
    await app.request('/ingest/logs', {
      method: 'POST',
      headers: { 'authorization': 'Bearer test-token-apps', 'content-type': 'application/json' },
      body: JSON.stringify(batch),
    })

    const streamed = JSON.parse(await nextEvent(reader, 'logs')) as Array<{ msg: string, id: number }>
    expect(streamed.map(e => e.msg)).toEqual(['boom'])
    expect(streamed[0]!.id).toBeTypeOf('number')

    controller.abort()
    await reader.cancel().catch(() => {})
    await vi.waitFor(() => expect(logBus.size).toBe(0))
  })

  // Last: closing the bus is for good.
  it('ends open tails on shutdown, so they don\'t hold the server open', async () => {
    const res = await app.request('/api/logs/tail', { headers: { cookie: await sessionCookie() } })
    const reader = res.body!.getReader()
    await nextEvent(reader, 'ready')

    logBus.close()
    await expect(nextEvent(reader, 'never')).rejects.toThrow('stream ended')
    expect(logBus.size).toBe(0)
  })
})
