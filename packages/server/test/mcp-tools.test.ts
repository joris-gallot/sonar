import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { beforeEach, describe, expect, it } from 'vitest'
import { API_KEY_HEADER } from '../src/auth/middleware.ts'
import { createClient } from '../src/mcp/client.ts'
import { resolveRange } from '../src/mcp/format.ts'
import { registerTools } from '../src/mcp/tools.ts'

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

describe('inbox tools', () => {
  it('lists new items with links and triages them', async () => {
    response = { items: [{ id: 7, kind: 'crash', app: 'reviu', status: 'new', title: 'boom', count: 3, appVersions: ['1.3.0'], firstSeenAt: 'a', lastSeenAt: 'b', kaneoTask: null }], counts: { new: 1, handled: 0, ignored: 0 }, apps: ['reviu'] }
    const call = await connect()

    const listed = JSON.parse((await call('list_inbox', { kind: 'crash' })).text)
    expect(requests[0]!.url.pathname).toBe('/api/inbox')
    expect(requests[0]!.url.searchParams.get('status')).toBe('new')
    expect(requests[0]!.url.searchParams.get('kind')).toBe('crash')
    expect(listed.items).toEqual([{ id: 7, kind: 'crash', app: 'reviu', status: 'new', title: 'boom', count: 3, versions: ['1.3.0'], firstSeen: 'a', lastSeen: 'b', url: 'https://sonar.test/inbox/7' }])

    response = { id: 7, status: 'handled', title: 'boom' }
    expect(JSON.parse((await call('update_inbox_status', { id: 7, status: 'handled' })).text)).toEqual({ id: 7, status: 'handled', title: 'boom' })
    expect(requests[1]!.url.pathname).toBe('/api/inbox/7')
  })

  it('keeps the end of long recent logs', async () => {
    response = { item: { id: 7, title: 'boom' }, reports: [{ receivedAt: 'r', payload: { message: 'boom', recentLogs: `${'x'.repeat(9000)}LAST LINE` } }] }
    const call = await connect()

    const body = JSON.parse((await call('get_inbox_item', { id: 7 })).text)
    expect(body.reports[0].recentLogs).toMatch(/^….*LAST LINE$/s)
    expect(body.reports[0].recentLogs.length).toBe(8001)
  })
})

describe('error tools', () => {
  it('gives the issue with app frames first and the logs of its request', async () => {
    const issueResponse = {
      issue: { id: 3, projectName: 'reviu-backend', status: 'unresolved', title: 'TypeError: boom', culprit: 'getPull (src/pulls.ts:42)', count: 2, firstSeenAt: 'a', lastSeenAt: 'b', releases: ['1.3.0'] },
      daily: [{ day: '2026-10-17', count: 2 }],
      events: [{ id: 9, receivedAt: '2026-10-17T10:00:00.000Z', release: '1.3.0', requestId: 'req-1' }, { id: 8, receivedAt: '2026-10-17T09:00:00.000Z', release: null, requestId: null }],
      latest: {
        receivedAt: '2026-10-17T10:00:00.000Z',
        requestId: 'req-1',
        payload: {
          release: '1.3.0',
          tags: { requestId: 'req-1' },
          exception: { values: [{ type: 'TypeError', value: 'boom', stacktrace: { frames: [
            { function: 'dispatch', filename: 'node_modules/hono/compose.js', lineno: 22, in_app: false },
            { function: 'getPull', filename: 'src/pulls.ts', lineno: 42, colno: 7, in_app: true, context_line: '  return pull.head.sha' },
          ] } }] },
        },
      },
    }
    const call = await (async () => {
      const fetch = async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input)
        requests.push({ url, headers: new Headers(init?.headers) })
        return Response.json(url.pathname === '/api/logs' ? { entries: [log({ msg: 'GET /api/pulls/1 started' })], nextCursor: null } : issueResponse)
      }
      const server = new McpServer({ name: 'sonar', version: '0.0.0' })
      registerTools(server, createClient(BASE_URL, 'sonar_key', fetch), BASE_URL)
      const [a, b] = InMemoryTransport.createLinkedPair()
      const client = new Client({ name: 'test', version: '0.0.0' })
      await Promise.all([server.connect(b), client.connect(a)])
      return (args: Record<string, unknown>) => client.callTool({ name: 'get_issue', arguments: args }) as Promise<{ content: { text: string }[] }>
    })()

    const body = JSON.parse((await call({ id: 3 })).content[0]!.text)
    expect(body.latestEvent.exceptions).toEqual([{ exception: 'TypeError: boom', stack: ['getPull at src/pulls.ts:42:7\n    > return pull.head.sha'], omittedFrames: 1 }])
    expect(requests[1]!.url.searchParams.get('requestId')).toBe('req-1')
    expect(body.requestLogs.map((l: { msg: string }) => l.msg)).toEqual(['GET /api/pulls/1 started'])
    expect(body.otherEvents).toEqual([{ receivedAt: '2026-10-17T09:00:00.000Z' }])
  })
})

describe('traffic and uptime tools', () => {
  const SITE = { id: '910fe634-7e37-486a-80d4-831bbecbf3da', name: 'kinora.dev', domains: ['kinora.dev'], createdAt: '2026-10-18T10:00:00.000Z' }
  const summary = { visitors: 12, visits: 15, pageviews: 40, events: 6, bounceRate: 0.4, visitDuration: 75 }

  async function connectRouted(route: (url: URL) => unknown) {
    const fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input)
      requests.push({ url, headers: new Headers(init?.headers) })
      return Response.json(route(url))
    }
    const server = new McpServer({ name: 'sonar', version: '0.0.0' })
    registerTools(server, createClient(BASE_URL, 'sonar_key', fetch), BASE_URL)
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '0.0.0' })
    await Promise.all([server.connect(b), client.connect(a)])
    return async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args }) as { content: { text: string }[], isError?: boolean }
      return { isError: result.isError ?? false, text: result.content[0]!.text }
    }
  }

  it('finds the site by name and gathers its overview and top values', async () => {
    const call = await connectRouted((url) => {
      if (url.pathname.endsWith('/sites'))
        return [SITE]
      if (url.pathname.endsWith('/overview'))
        return { summary, previous: { ...summary, visitors: 8 }, unit: 'day', buckets: [{ bucket: '2026-10-17', count: 40 }] }
      return [{ value: url.searchParams.get('dimension'), visitors: 3, count: 5 }]
    })

    const body = JSON.parse((await call('traffic_overview', { site: 'Kinora.dev', since: '7d' })).text)
    const overview = requests.find(r => r.url.pathname.endsWith('/overview'))!.url
    expect(overview.pathname).toBe(`/api/traffic/sites/${SITE.id}/overview`)
    expect(overview.searchParams.get('tz')).toBeTruthy()
    expect(body).toMatchObject({ site: 'kinora.dev', visitors: 12, previousPeriod: { visitors: 8 }, pageviewsPerDay: [{ bucket: '2026-10-17', count: 40 }] })
    expect(Object.keys(body.top)).toEqual(['pages', 'referrer', 'country', 'browser', 'os', 'device'])
    expect(body.top.pages).toEqual([{ value: 'path', visitors: 3, count: 5 }])
    expect(body.url).toBe(`${BASE_URL}/traffic?site=${SITE.id}`)
  })

  it('names the known sites when one is missing', async () => {
    const call = await connectRouted(() => [SITE])
    const result = await call('traffic_overview', { site: 'reviu.dev' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('Websites: kinora.dev')
  })

  it('lists events, then the properties of one with their values', async () => {
    const call = await connectRouted((url) => {
      if (url.pathname.endsWith('/sites'))
        return [SITE]
      if (url.pathname.endsWith('/events'))
        return { unit: 'day', buckets: [], events: [{ value: 'get-started-hero', visitors: 4, count: 5 }] }
      return url.searchParams.get('property')
        ? [{ value: 'pro', count: 3, visitors: 2 }]
        : [{ value: 'plan', count: 3, visitors: 0 }]
    })

    const events = JSON.parse((await call('list_events', { site: SITE.id })).text)
    expect(events.events).toEqual([{ name: 'get-started-hero', count: 5, visitors: 4 }])

    const detail = JSON.parse((await call('list_events', { site: 'kinora.dev', event: 'pricing-pro' })).text)
    expect(requests.at(-1)!.url.searchParams.get('property')).toBe('plan')
    expect(detail.properties).toEqual([{ name: 'plan', sentWith: 3, values: [{ value: 'pro', count: 3, visitors: 2 }] }])
  })

  it('sums up the uptime checks, and details one with its outages', async () => {
    const check = { id: 4, name: 'reviu-backend', url: 'https://api.reviu.dev/healthcheck', intervalSeconds: 60, timeoutSeconds: 10, status: 'down', statusSince: '2026-10-18T12:00:00.000Z', lastCheckedAt: '2026-10-18T12:05:00.000Z', last: { status: 'down', responseMs: 30, httpStatus: 503, error: 'HTTP 503: db error', services: { db: 'error' } }, uptime24h: 0.99, uptime30d: 0.999, avgResponseMs: 80, days: [{ day: '2026-10-18', total: 300, down: 5, degraded: 0 }] }
    const call = await connectRouted(url => url.pathname.endsWith('/checks')
      ? [check]
      : { bucketMinutes: 15, responses: [{ start: '2026-10-18T12:00:00.000Z', avgMs: 80, total: 15, worst: 'down' }], incidents: [{ id: 1, checkId: 4, status: 'down', startedAt: '2026-10-18T12:00:00.000Z', endedAt: null, error: 'HTTP 503: db error' }] })

    const list = JSON.parse((await call('uptime_status', {})).text)
    expect(list).toEqual([expect.objectContaining({ name: 'reviu-backend', status: 'down', target: check.url, url: `${BASE_URL}/uptime/4` })])
    expect(list[0].days).toBeUndefined()

    const detail = JSON.parse((await call('uptime_status', { check: 'Reviu-Backend' })).text)
    expect(requests.at(-1)!.url.pathname).toBe('/api/uptime/checks/4')
    expect(detail.incidents[0]).toMatchObject({ status: 'down', endedAt: null })
    expect(detail.responsesPer15Minutes).toHaveLength(1)
  })
})

describe('server_metrics', () => {
  it('lists the hosts, then details one without the containers\' history', async () => {
    const host = { host: 'apps', ts: '2026-10-18T12:00:00.000Z', bucketSeconds: 30, cpu: 0.1, cores: 4, memoryUsed: 4e9, memoryTotal: 8e9, swapUsed: 0, swapTotal: 2e9, load1: 0.4, load5: 0.3, load15: 0.2, diskUsed: 60e9, diskTotal: 160e9, diskRead: 1e5, diskWrite: 2e5, netRx: 5e4, netTx: 9e4 }
    const call = await (async () => {
      const fetch = async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input)
        requests.push({ url, headers: new Headers(init?.headers) })
        return Response.json(url.pathname.endsWith('/hosts')
          ? [host]
          : { bucketSeconds: 120, series: [{ ts: host.ts, cpu: 0.1 }], containers: [{ containerId: 'c1', name: 'reviu-backend-1', service: 'reviu-backend', ts: host.ts, cpu: 0.02, memory: 1.5e8, history: [{ ts: host.ts, cpu: 0.02, memory: 1.5e8 }] }] })
      }
      const server = new McpServer({ name: 'sonar', version: '0.0.0' })
      registerTools(server, createClient(BASE_URL, 'sonar_key', fetch), BASE_URL)
      const [a, b] = InMemoryTransport.createLinkedPair()
      const client = new Client({ name: 'test', version: '0.0.0' })
      await Promise.all([server.connect(b), client.connect(a)])
      return async (args: Record<string, unknown>) => {
        const result = await client.callTool({ name: 'server_metrics', arguments: args }) as { content: { text: string }[], isError?: boolean }
        return { isError: result.isError ?? false, text: result.content[0]!.text }
      }
    })()

    expect(JSON.parse((await call({})).text)).toEqual([expect.objectContaining({ host: 'apps', url: `${BASE_URL}/servers?host=apps` })])
    expect((await call({ host: 'web' })).text).toContain('Hosts: apps')

    const detail = JSON.parse((await call({ host: 'apps', since: '24h' })).text)
    const query = requests.at(-1)!.url
    expect(query.pathname).toBe('/api/servers/hosts/apps')
    expect(new Date(query.searchParams.get('to')!).getTime() - new Date(query.searchParams.get('from')!).getTime()).toBe(24 * 3600_000)
    expect(detail.containers).toEqual([{ containerId: 'c1', name: 'reviu-backend-1', service: 'reviu-backend', ts: host.ts, cpu: 0.02, memory: 1.5e8 }])
  })
})

describe('search console tools', () => {
  it('pass their arguments to the Search Console API', async () => {
    response = { site: 'sc-domain:kinora.dev' }
    const call = await connect()

    await call('search_console_performance', { site: 'kinora.dev', days: 7, dimensions: ['query', 'page'], device: 'mobile', compare: false })
    expect(requests[0]!.url.pathname).toBe('/api/search-console/performance')
    expect(Object.fromEntries(requests[0]!.url.searchParams)).toEqual({ site: 'kinora.dev', days: '7', dimensions: 'query,page', device: 'mobile', compare: 'false' })

    await call('search_console_index_audit', { site: 'kinora.dev', sitemaps: ['https://kinora.dev/a.xml', 'https://kinora.dev/b.xml'] })
    expect(requests[1]!.url.pathname).toBe('/api/search-console/index-audit')
    expect(requests[1]!.url.searchParams.get('sitemaps')).toBe('https://kinora.dev/a.xml,https://kinora.dev/b.xml')

    await call('search_console_inspect_url', { url: 'https://docs.kinora.dev/guides/mcp/' })
    expect(Object.fromEntries(requests[2]!.url.searchParams)).toEqual({ url: 'https://docs.kinora.dev/guides/mcp/' })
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
