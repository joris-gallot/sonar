import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { LogsClient } from './client.ts'
import type { LevelName } from './format.ts'
import { z } from 'zod'
import { unwrap } from './client.ts'
import { explorerUrl, formatLog, LOG_LEVELS, resolveRange } from './format.ts'

const MAX_SEARCH_RESULTS = 200
const MAX_REQUEST_LOGS = 500

function ok(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] }
}

function fail(message: string) {
  return { content: [{ type: 'text' as const, text: `sonar: ${message}` }], isError: true }
}

async function guard(fn: () => Promise<ReturnType<typeof ok>>) {
  try {
    return await fn()
  }
  catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
}

function rangeInput(defaultSince: string) {
  return {
    since: z.string().optional().describe(`How far back from now, like 15m, 6h or 7d (default ${defaultSince}). Ignored when from is set.`),
    from: z.iso.datetime({ offset: true }).optional().describe('Start of the range (ISO 8601), instead of since.'),
    to: z.iso.datetime({ offset: true }).optional().describe('End of the range (ISO 8601); defaults to now.'),
  }
}

const filterInput = {
  services: z.array(z.string()).optional().describe('Only these services (names from list_services).'),
  hosts: z.array(z.string()).optional().describe('Only these hosts (VPS names, e.g. apps, ops).'),
  level: z.enum(Object.keys(LOG_LEVELS) as [LevelName, ...LevelName[]]).optional().describe('Minimum level: error returns error and fatal.'),
  query: z.string().optional().describe('Case-insensitive substring of the message.'),
}

export function registerTools(server: McpServer, client: LogsClient, baseUrl: string): void {
  server.registerTool('list_services', {
    title: 'List services and hosts',
    description: 'Services and hosts (VPS) that sent logs in the range. Start here to find the service names to filter on.',
    inputSchema: rangeInput('24h'),
  }, input => guard(async () => {
    const { from, to } = resolveRange(input, '24h')
    return ok(await unwrap(client.facets.$get({ query: { from: from.toISOString(), to: to.toISOString() } })))
  }))

  server.registerTool('search_logs', {
    title: 'Search logs',
    description: 'Production logs of the apps (containers on the VPS), newest first, with filters on service, host, minimum level and message text. Each result has its request id when the app logs one (pass it to get_request for the whole request) and a sonar explorer URL to share with the user.',
    inputSchema: {
      ...rangeInput('1h'),
      ...filterInput,
      limit: z.number().int().min(1).max(MAX_SEARCH_RESULTS).optional().describe('Maximum results (default 50).'),
      cursor: z.string().optional().describe('nextCursor of a previous call, for older results.'),
    },
  }, input => guard(async () => {
    const { from, to } = resolveRange(input, '1h')
    const minLevel = input.level && LOG_LEVELS[input.level]
    const page = await unwrap(client.$get({
      query: {
        from: from.toISOString(),
        to: to.toISOString(),
        service: input.services ?? [],
        host: input.hosts ?? [],
        ...(minLevel !== undefined && { minLevel: String(minLevel) }),
        ...(input.query && { search: input.query }),
        limit: String(input.limit ?? 50),
        ...(input.cursor && { cursor: input.cursor }),
      },
    }))
    return ok({
      range: { from: from.toISOString(), to: to.toISOString() },
      url: explorerUrl(baseUrl, { from, to, services: input.services, hosts: input.hosts, minLevel, search: input.query }),
      logs: page.entries.map(entry => formatLog(entry, baseUrl)),
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : { note: page.entries.length ? 'No older results in this range.' : 'No logs match: widen the range or loosen the filters.' }),
    })
  }))

  server.registerTool('get_request', {
    title: 'Get the logs of a request',
    description: 'Every log line of one HTTP request, oldest first, across services: what happened before an error. Takes the requestId of a search_logs result.',
    inputSchema: {
      requestId: z.string().min(1).describe('Request id, from search_logs.'),
      ...rangeInput('7d'),
    },
  }, input => guard(async () => {
    const { from, to } = resolveRange(input, '7d')
    const page = await unwrap(client.$get({
      query: { from: from.toISOString(), to: to.toISOString(), service: [], host: [], requestId: input.requestId, order: 'asc', limit: String(MAX_REQUEST_LOGS) },
    }))
    if (page.entries.length === 0)
      return fail(`no logs for request ${input.requestId} between ${from.toISOString()} and ${to.toISOString()}. Logs are kept for a limited number of days.`)
    const first = new Date(page.entries[0]!.ts)
    const last = new Date(page.entries.at(-1)!.ts)
    return ok({
      requestId: input.requestId,
      url: explorerUrl(baseUrl, { from: new Date(first.getTime() - 60_000), to: new Date(last.getTime() + 60_000), requestId: input.requestId }),
      // The request's id and link are given once above.
      logs: page.entries.map(({ requestId: _requestId, ...entry }) => formatLog({ ...entry, requestId: null })),
      ...(page.nextCursor && { truncated: `showing the first ${MAX_REQUEST_LOGS} lines` }),
    })
  }))

  server.registerTool('log_volume', {
    title: 'Log volume over time',
    description: 'Number of logs per time bucket and level, with the same filters as search_logs: shows when errors started or a service went quiet.',
    inputSchema: { ...rangeInput('24h'), ...filterInput },
  }, input => guard(async () => {
    const { from, to } = resolveRange(input, '24h')
    const minLevel = input.level && LOG_LEVELS[input.level]
    const { bucketMs, buckets } = await unwrap(client.histogram.$get({
      query: {
        from: from.toISOString(),
        to: to.toISOString(),
        service: input.services ?? [],
        host: input.hosts ?? [],
        ...(minLevel !== undefined && { minLevel: String(minLevel) }),
        ...(input.query && { search: input.query }),
      },
    }))
    const names = new Map(Object.entries(LOG_LEVELS).map(([name, value]) => [String(value), name]))
    return ok({
      bucketMinutes: bucketMs / 60_000,
      note: 'Buckets without logs are left out.',
      buckets: buckets.map(b => ({
        start: b.start,
        ...Object.fromEntries(Object.entries(b.levels).map(([level, count]) => [names.get(level) ?? level, count])),
      })),
    })
  }))
}
