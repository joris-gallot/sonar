import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../src/app.ts'
import { db } from '../src/db/index.ts'
import { logStore } from '../src/logs/index.ts'

const DAY_MS = 24 * 60 * 60 * 1000

function vectorEvent(message: string): Record<string, unknown> {
  return {
    message,
    timestamp: new Date().toISOString(),
    container_name: '/kinora-server.1.abc',
    stream: 'stdout',
    label: { 'com.docker.swarm.service.name': 'kinora-server' },
  }
}

async function post(body: string | Uint8Array, headers: Record<string, string> = {}): Promise<Response> {
  return app.request('/ingest/logs', {
    method: 'POST',
    headers: { 'authorization': 'Bearer test-token-apps', 'content-type': 'application/json', ...headers },
    body,
  })
}

async function storedLogs() {
  const now = Date.now()
  return (await logStore.query({ from: new Date(now - DAY_MS), to: new Date(now + DAY_MS), limit: 100 })).entries
}

beforeAll(async () => {
  await logStore.ensurePartitions(new Date(Date.now() - DAY_MS), new Date(Date.now() + DAY_MS))
})

beforeEach(async () => {
  await db.execute(sql`TRUNCATE logs`)
})

afterAll(async () => {
  await db.$client.end()
})

describe('log ingest endpoint', () => {
  it('stores a gzipped JSON array batch under the host bound to the token', async () => {
    const batch = [vectorEvent('{"level":30,"msg":"hello"}'), vectorEvent('plain line')]
    const res = await post(gzipSync(JSON.stringify(batch)), { 'content-encoding': 'gzip' })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ accepted: 2, rejected: 0, duplicates: 0 })
    const logs = await storedLogs()
    expect(logs.map(l => l.msg).sort()).toEqual(['hello', 'plain line'])
    expect(logs.every(l => l.host === 'apps' && l.service === 'kinora-server')).toBe(true)
  })

  it('accepts newline-delimited JSON and skips invalid events', async () => {
    const body = [JSON.stringify(vectorEvent('ok')), JSON.stringify({ nope: true })].join('\n')
    const res = await post(body, { 'content-type': 'application/x-ndjson' })

    expect(await res.json()).toEqual({ accepted: 1, rejected: 1, duplicates: 0 })
    expect(await storedLogs()).toHaveLength(1)
  })

  it('drops lines Vector re-sends for a stopping container', async () => {
    const line = { ...vectorEvent('last line'), container_id: 'c1' }
    const first = await post(JSON.stringify([vectorEvent('first'), line, line]))
    expect(await first.json()).toEqual({ accepted: 2, rejected: 0, duplicates: 1 })

    const again = await post(JSON.stringify([line]))
    expect(await again.json()).toEqual({ accepted: 0, rejected: 0, duplicates: 1 })
    expect(await storedLogs()).toHaveLength(2)
  })

  it('accepts a batch retried after a failed insert', async () => {
    const line = { ...vectorEvent('retried'), container_id: 'c2' }
    vi.spyOn(logStore, 'insert').mockRejectedValueOnce(new Error('db down'))
    expect((await post(JSON.stringify([line]))).status).toBe(500)

    expect(await (await post(JSON.stringify([line]))).json()).toEqual({ accepted: 1, rejected: 0, duplicates: 0 })
  })

  it('strips NUL bytes, which Postgres refuses, from lines, JSON fields and attrs', async () => {
    const res = await post(JSON.stringify([
      vectorEvent('bin\u0000ary'),
      vectorEvent(String.raw`{"msg":"js\u0000on","requestId":"r\u00001","bad\u0000key":"x\u0000y"}`),
    ]))

    expect(await res.json()).toEqual({ accepted: 2, rejected: 0, duplicates: 0 })
    const logs = await storedLogs()
    expect(logs.map(l => l.msg).sort()).toEqual(['binary', 'json'])
    const json = logs.find(l => l.msg === 'json')
    expect(json?.requestId).toBe('r1')
    expect(json?.attrs).toMatchObject({ badkey: 'xy' })
  })

  it('rejects missing or unknown tokens', async () => {
    const body = JSON.stringify([vectorEvent('x')])
    expect((await post(body, { authorization: '' })).status).toBe(401)
    expect((await post(body, { authorization: 'Bearer wrong' })).status).toBe(401)
    expect(await storedLogs()).toHaveLength(0)
  })

  it('rejects malformed payloads and unsupported encodings', async () => {
    expect((await post('{"message":')).status).toBe(400)
    expect((await post('not gzip', { 'content-encoding': 'gzip' })).status).toBe(400)
    expect((await post('[]', { 'content-encoding': 'br' })).status).toBe(415)
  })

  it('rejects gzip bombs beyond the decompressed limit', async () => {
    const huge = gzipSync(Buffer.alloc(25 * 1024 * 1024, 'a'))
    expect((await post(huge, { 'content-encoding': 'gzip' })).status).toBe(413)
  })

  it('rejects bodies over the size limit', async () => {
    expect((await post(randomBytes(11 * 1024 * 1024))).status).toBe(413)
  })
})
