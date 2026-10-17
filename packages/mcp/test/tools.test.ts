import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { beforeEach, describe, expect, it } from 'vitest'
import { API_KEY_HEADER, createClient } from '../src/client.ts'
import { resolveRange } from '../src/format.ts'
import { registerTools } from '../src/tools.ts'

const BASE_URL = 'https://sonar.test'
let requests: { url: URL, headers: Headers }[]
let response: unknown

function log(overrides: Record<string, unknown> = {}) {
  return { id: 1, ts: '2026-10-17T10:00:00.000Z', receivedAt: '2026-10-17T10:00:00.000Z', host: 'apps', service: 'reviu-backend', level: 50, msg: 'boom', requestId: 'req-1', attrs: { docker: { container: 'c' }, userId: 'u1' }, ...overrides }
}

async function connect() {
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: new URL(input instanceof Request ? input.url : input), headers: new Headers(init?.headers) })
    return Response.json(response)
  }
  const server = new McpServer({ name: 'sonar', version: '0.0.0' })
  registerTools(server, createClient(BASE_URL, 'sonar_key', fetch), BASE_URL)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '0.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  return async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args }) as { content: { text: string }[], isError?: boolean }
    return { isError: result.isError ?? false, text: result.content[0]!.text }
  }
}

beforeEach(() => {
  requests = []
})

describe('search_logs', () => {
  it('maps filters to the logs API and returns compact entries with explorer links', async () => {
    response = { entries: [log()], nextCursor: '123-1' }
    const call = await connect()

    const result = await call('search_logs', { since: '30m', services: ['reviu-backend'], level: 'error', query: 'timeout', limit: 20 })
    const query = requests[0]!.url.searchParams
    expect(requests[0]!.url.pathname).toBe('/api/logs')
    expect(requests[0]!.headers.get(API_KEY_HEADER)).toBe('sonar_key')
    expect(query.getAll('service')).toEqual(['reviu-backend'])
    expect(query.get('minLevel')).toBe('50')
    expect(query.get('search')).toBe('timeout')
    expect(query.get('limit')).toBe('20')
    expect(new Date(query.get('to')!).getTime() - new Date(query.get('from')!).getTime()).toBe(30 * 60_000)

    const body = JSON.parse(result.text)
    expect(body.nextCursor).toBe('123-1')
    expect(body.url).toContain('level=error')
    expect(body.logs).toEqual([{
      time: '2026-10-17T10:00:00.000Z',
      level: 'error',
      service: 'reviu-backend',
      host: 'apps',
      msg: 'boom',
      requestId: 'req-1',
      attrs: '{"userId":"u1"}',
      url: expect.stringContaining('request=req-1'),
    }])
  })

  it('reports API errors as tool errors', async () => {
    response = { error: 'Invalid or revoked API key.' }
    const fetch = async () => Response.json(response, { status: 401 })
    const server = new McpServer({ name: 'sonar', version: '0.0.0' })
    registerTools(server, createClient(BASE_URL, 'bad', fetch), BASE_URL)
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '0.0.0' })
    await Promise.all([server.connect(b), client.connect(a)])

    const result = await client.callTool({ name: 'search_logs', arguments: {} }) as { content: { text: string }[], isError: boolean }
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toBe('sonar: Invalid or revoked API key.')
  })
})

describe('get_request', () => {
  it('reads the request oldest first and fails clearly when nothing matches', async () => {
    response = { entries: [log({ msg: 'start' }), log({ id: 2, ts: '2026-10-17T10:00:02.000Z', msg: 'end' })], nextCursor: null }
    const call = await connect()

    const found = JSON.parse((await call('get_request', { requestId: 'req-1' })).text)
    expect(requests[0]!.url.searchParams.get('order')).toBe('asc')
    expect(requests[0]!.url.searchParams.get('requestId')).toBe('req-1')
    expect(found.logs.map((l: { msg: string }) => l.msg)).toEqual(['start', 'end'])

    response = { entries: [], nextCursor: null }
    const missing = await call('get_request', { requestId: 'nope' })
    expect(missing.isError).toBe(true)
    expect(missing.text).toContain('no logs for request nope')
  })
})

describe('log_volume', () => {
  it('names the levels of each bucket', async () => {
    response = { bucketMs: 1_800_000, buckets: [{ start: '2026-10-17T10:00:00.000Z', levels: { 30: 4, 50: 1 } }] }
    const call = await connect()

    const body = JSON.parse((await call('log_volume', { since: '6h' })).text)
    expect(body.bucketMinutes).toBe(30)
    expect(body.buckets).toEqual([{ start: '2026-10-17T10:00:00.000Z', info: 4, error: 1 }])
  })
})

describe('resolveRange', () => {
  const now = Date.parse('2026-10-17T12:00:00Z')

  it('reads durations and explicit bounds', () => {
    expect(resolveRange({ since: '2d' }, '1h', now).from.toISOString()).toBe('2026-10-15T12:00:00.000Z')
    expect(resolveRange({}, '15m', now).from.toISOString()).toBe('2026-10-17T11:45:00.000Z')
    expect(resolveRange({ from: '2026-10-01T00:00:00Z', since: '1h' }, '1h', now).from.toISOString()).toBe('2026-10-01T00:00:00.000Z')
  })

  it('rejects unknown durations', () => {
    expect(() => resolveRange({ since: 'yesterday' }, '1h', now)).toThrow('Invalid duration')
  })
})
