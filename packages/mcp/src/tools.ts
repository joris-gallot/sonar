import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { SonarClient } from './client.ts'
import type { LevelName } from './format.ts'
import { z } from 'zod'
import { unwrap } from './client.ts'
import { explorerUrl, formatErrorEvent, formatLog, LOG_LEVELS, resolveRange } from './format.ts'

const MAX_SEARCH_RESULTS = 200
const MAX_REQUEST_LOGS = 500
const MAX_INBOX_ITEMS = 100
const MAX_ISSUES = 100
const MAX_REQUEST_LOGS_IN_ISSUE = 100
// Logs of the failing request: it ran shortly before the error was received.
const REQUEST_WINDOW_MS = 15 * 60_000
// A crash report can carry 40 KB of backtrace and 70 KB of logs.
const MAX_REPORT_FIELD_CHARS = 8000

function truncateReport(payload: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(payload).map(([key, value]) => {
    if (typeof value !== 'string' || value.length <= MAX_REPORT_FIELD_CHARS)
      return [key, value]
    // Logs matter most at their end (right before the crash), a backtrace at its start.
    return [key, key === 'recentLogs' ? `…${value.slice(-MAX_REPORT_FIELD_CHARS)}` : `${value.slice(0, MAX_REPORT_FIELD_CHARS)}…`]
  }))
}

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

export function registerTools(server: McpServer, api: SonarClient, baseUrl: string): void {
  const client = api.logs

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

  server.registerTool('list_inbox', {
    title: 'List inbox items',
    description: 'User feedback (bug reports, feature requests) and crash reports sent by the apps, most recent activity first. Crashes are grouped: same message and location is one item, with how many times it happened and in which app versions. Defaults to new (untriaged) items.',
    inputSchema: {
      status: z.enum(['new', 'handled', 'ignored', 'all']).optional().describe('Default new.'),
      kind: z.enum(['crash', 'bug', 'feature']).optional().describe('Only crashes, bug reports or feature requests.'),
      apps: z.array(z.string()).optional().describe('Only these apps (e.g. reviu, kinora).'),
    },
  }, input => guard(async () => {
    const status = input.status ?? 'new'
    const { items, counts } = await unwrap(api.inbox.$get({
      query: { ...(status !== 'all' && { status }), ...(input.kind && { kind: input.kind }), app: input.apps ?? [], limit: String(MAX_INBOX_ITEMS) },
    }))
    return ok({
      counts,
      items: items.map(item => ({
        id: item.id,
        kind: item.kind,
        app: item.app,
        status: item.status,
        title: item.title,
        ...(item.kind === 'crash' && { count: item.count, versions: item.appVersions, firstSeen: item.firstSeenAt }),
        lastSeen: item.lastSeenAt,
        ...(item.kaneoTask && { kaneoTask: item.kaneoTask.url }),
        url: `${baseUrl.replace(/\/$/, '')}/inbox/${item.id}`,
      })),
    })
  }))

  server.registerTool('get_inbox_item', {
    title: 'Get an inbox item',
    description: 'One feedback or crash with its latest reports as the app sent them: description, or message, location, backtrace, app version, platform, context and the recent logs captured before the crash.',
    inputSchema: {
      id: z.number().int().positive().describe('Item id, from list_inbox.'),
      reports: z.number().int().min(1).max(20).optional().describe('How many of the latest reports to include (default 3).'),
    },
  }, input => guard(async () => {
    const { item, reports } = await unwrap(api.inbox[':id'].$get({ param: { id: String(input.id) } }))
    return ok({
      ...item,
      url: `${baseUrl.replace(/\/$/, '')}/inbox/${item.id}`,
      reports: reports.slice(0, input.reports ?? 3).map(r => ({ receivedAt: r.receivedAt, ...truncateReport(r.payload) })),
    })
  }))

  server.registerTool('update_inbox_status', {
    title: 'Triage an inbox item',
    description: 'Mark an item handled (fixed or answered), ignored (not worth acting on: new occurrences of an ignored crash stay quiet), or new again. A handled crash that happens again comes back to new by itself.',
    inputSchema: {
      id: z.number().int().positive().describe('Item id, from list_inbox.'),
      status: z.enum(['new', 'handled', 'ignored']),
    },
  }, input => guard(async () => {
    const item = await unwrap(api.inbox[':id'].$patch({ param: { id: String(input.id) }, json: { status: input.status } }))
    return ok({ id: item.id, status: item.status, title: item.title })
  }))

  server.registerTool('list_issues', {
    title: 'List error issues',
    description: 'Errors the apps sent through their Sentry SDKs, grouped into issues (same exception at the same place in the code), most recently seen first, with how many events each had. Defaults to unresolved issues.',
    inputSchema: {
      status: z.enum(['unresolved', 'resolved', 'ignored', 'all']).optional().describe('Default unresolved.'),
      projects: z.array(z.string()).optional().describe('Only these projects (e.g. reviu-backend).'),
      query: z.string().optional().describe('Case-insensitive substring of the error title.'),
    },
  }, input => guard(async () => {
    const status = input.status ?? 'unresolved'
    const baseQuery = { ...(status !== 'all' && { status }), ...(input.query && { q: input.query }), limit: String(MAX_ISSUES) }
    let result = await unwrap(api.errors.issues.$get({ query: { ...baseQuery, project: [] } }))
    if (input.projects?.length) {
      const ids = result.projects.filter(p => input.projects!.includes(p.name)).map(p => String(p.id))
      if (!ids.length)
        return fail(`no project named ${input.projects.join(', ')}. Projects: ${result.projects.map(p => p.name).join(', ') || 'none'}.`)
      result = await unwrap(api.errors.issues.$get({ query: { ...baseQuery, project: ids } }))
    }
    return ok({
      counts: result.counts,
      issues: result.issues.map(issue => ({
        id: issue.id,
        project: issue.projectName,
        status: issue.status,
        level: issue.level,
        title: issue.title,
        ...(issue.culprit && { culprit: issue.culprit }),
        events: issue.count,
        firstSeen: issue.firstSeenAt,
        lastSeen: issue.lastSeenAt,
        ...(issue.releases.length && { releases: issue.releases }),
        url: `${baseUrl.replace(/\/$/, '')}/errors/${issue.id}`,
      })),
    })
  }))

  server.registerTool('get_issue', {
    title: 'Get an error issue',
    description: 'One error issue with its latest event: the exception chain and its stack trace (app frames with their code line), tags, release, request and user, the last breadcrumbs, and the logs of the same request when the app tags errors with their request id.',
    inputSchema: {
      id: z.number().int().positive().describe('Issue id, from list_issues.'),
    },
  }, input => guard(async () => {
    const { issue, events, daily, latest } = await unwrap(api.errors.issues[':id'].$get({ param: { id: String(input.id) } }))
    const payload = (latest?.payload ?? {}) as Record<string, unknown>
    let requestLogs: ReturnType<typeof formatLog>[] | undefined
    if (latest?.requestId) {
      const at = new Date(latest.receivedAt).getTime()
      const page = await unwrap(client.$get({
        query: { from: new Date(at - REQUEST_WINDOW_MS).toISOString(), to: new Date(at + REQUEST_WINDOW_MS).toISOString(), service: [], host: [], requestId: latest.requestId, order: 'asc', limit: String(MAX_REQUEST_LOGS_IN_ISSUE) },
      }))
      requestLogs = page.entries.map(({ requestId: _requestId, ...entry }) => formatLog({ ...entry, requestId: null }))
    }
    return ok({
      id: issue.id,
      project: issue.projectName,
      status: issue.status,
      title: issue.title,
      ...(issue.culprit && { culprit: issue.culprit }),
      events: issue.count,
      firstSeen: issue.firstSeenAt,
      lastSeen: issue.lastSeenAt,
      releases: issue.releases,
      eventsPerDay: daily,
      url: `${baseUrl.replace(/\/$/, '')}/errors/${issue.id}`,
      ...(latest && {
        latestEvent: {
          receivedAt: latest.receivedAt,
          ...formatErrorEvent(payload),
          ...(latest.requestId && { requestId: latest.requestId }),
        },
      }),
      ...(requestLogs && { requestLogs }),
      otherEvents: events.slice(1).map(e => ({ receivedAt: e.receivedAt, ...(e.release && { release: e.release }), ...(e.requestId && { requestId: e.requestId }) })),
    })
  }))

  server.registerTool('update_issue_status', {
    title: 'Triage an error issue',
    description: 'Mark an issue resolved (fixed: it reopens by itself if it happens again), ignored (new events stay quiet), or unresolved.',
    inputSchema: {
      id: z.number().int().positive().describe('Issue id, from list_issues.'),
      status: z.enum(['unresolved', 'resolved', 'ignored']),
    },
  }, input => guard(async () => {
    const issue = await unwrap(api.errors.issues[':id'].$patch({ param: { id: String(input.id) }, json: { status: input.status } }))
    return ok({ id: issue.id, status: issue.status, title: issue.title })
  }))
}
