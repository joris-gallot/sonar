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
const TOP_VALUES = 10
const TRAFFIC_DIMENSIONS = ['path', 'referrer', 'country', 'browser', 'os', 'device'] as const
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

async function findSite(api: SonarClient, site: string) {
  const sites = await unwrap(api.traffic.sites.$get())
  const wanted = site.trim().toLowerCase()
  const match = sites.find(s => s.id === wanted || s.name.toLowerCase() === wanted)
  if (!match)
    throw new Error(`no website named ${site}. Websites: ${sites.map(s => s.name).join(', ') || 'none'}.`)
  return match
}

function trafficUrl(baseUrl: string, siteId: string, tab?: 'events') {
  const params = new URLSearchParams({ site: siteId, ...(tab && { tab }) })
  return `${baseUrl.replace(/\/$/, '')}/traffic?${params}`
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

/** `timeZone` sets the day buckets, like the UI follows the viewer's browser. */
export function registerTools(server: McpServer, api: SonarClient, baseUrl: string, timeZone = 'UTC'): void {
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

  server.registerTool('list_sites', {
    title: 'List websites',
    description: 'Websites whose visitors and events sonar counts (pageviews from its tracker script, custom events, and apps posting events themselves). Start here to find the site names.',
    inputSchema: {},
  }, () => guard(async () => {
    const sites = await unwrap(api.traffic.sites.$get())
    return ok(sites.map(site => ({ name: site.name, id: site.id, domains: site.domains.length ? site.domains : 'any', url: trafficUrl(baseUrl, site.id) })))
  }))

  const siteInput = z.string().min(1).describe('Website name or id, from list_sites.')

  server.registerTool('traffic_overview', {
    title: 'Traffic overview of a website',
    description: 'Visitors, visits, pageviews, events, bounce rate and average visit duration of a website over a range, compared with the period just before, with pageviews per hour or day and the top pages, referrers, countries, browsers, OS and devices. Visitors are counted without cookies, per day.',
    inputSchema: { site: siteInput, ...rangeInput('7d') },
  }, input => guard(async () => {
    const site = await findSite(api, input.site)
    const { from, to } = resolveRange(input, '7d')
    const range = { from: from.toISOString(), to: to.toISOString(), tz: timeZone }
    const param = { id: site.id }
    const [overview, tops] = await Promise.all([
      unwrap(api.traffic.sites[':id'].overview.$get({ param, query: range })),
      Promise.all(TRAFFIC_DIMENSIONS.map(dimension => unwrap(api.traffic.sites[':id'].breakdown.$get({ param, query: { ...range, dimension, limit: String(TOP_VALUES) } })))),
    ])
    return ok({
      site: site.name,
      range: { from: range.from, to: range.to, timeZone },
      url: trafficUrl(baseUrl, site.id),
      ...overview.summary,
      previousPeriod: overview.previous,
      [overview.unit === 'hour' ? 'pageviewsPerHour' : 'pageviewsPerDay']: overview.buckets,
      top: Object.fromEntries(TRAFFIC_DIMENSIONS.map((dimension, i) => [dimension === 'path' ? 'pages' : dimension, tops[i]])),
    })
  }))

  server.registerTool('list_events', {
    title: 'Custom events of a website',
    description: 'Custom events of a website over a range (clicks on tracked links, app actions), with how many times each happened and for how many visitors. Give an event to see the properties sent with it and their most frequent values.',
    inputSchema: {
      site: siteInput,
      event: z.string().min(1).max(50).optional().describe('Event name, from a previous call: returns its properties and their values.'),
      ...rangeInput('7d'),
    },
  }, input => guard(async () => {
    const site = await findSite(api, input.site)
    const { from, to } = resolveRange(input, '7d')
    const range = { from: from.toISOString(), to: to.toISOString(), tz: timeZone }
    const param = { id: site.id }
    const base = { site: site.name, range: { from: range.from, to: range.to }, url: trafficUrl(baseUrl, site.id, 'events') }
    if (!input.event) {
      const { events } = await unwrap(api.traffic.sites[':id'].events.$get({ param, query: range }))
      return ok({ ...base, events: events.map(e => ({ name: e.value, count: e.count, visitors: e.visitors })) })
    }
    const event = input.event
    const properties = await unwrap(api.traffic.sites[':id'].properties.$get({ param, query: { ...range, event } }))
    const values = await Promise.all(properties.slice(0, TOP_VALUES).map(p => unwrap(api.traffic.sites[':id'].properties.$get({ param, query: { ...range, event, property: p.value } }))))
    return ok({
      ...base,
      event,
      properties: properties.slice(0, TOP_VALUES).map((p, i) => ({
        name: p.value,
        sentWith: p.count,
        values: values[i]!.slice(0, TOP_VALUES).map(v => ({ value: v.value, count: v.count, visitors: v.visitors })),
      })),
    })
  }))

  server.registerTool('uptime_status', {
    title: 'Uptime of the apps and sites',
    description: 'Every uptime check (URLs sonar requests every minute or so, like the apps\' /healthcheck): its state (up, degraded, down, pending) and since when, the last answer (HTTP status, time, error, the services a healthcheck reported), uptime over 24 h and 30 days, and with a check name its outages of the last weeks and answer times of the last day.',
    inputSchema: {
      check: z.string().min(1).optional().describe('Check name or id: adds its latest outages and answer times.'),
    },
  }, input => guard(async () => {
    const checks = await unwrap(api.uptime.checks.$get({ query: { tz: timeZone } }))
    const summary = checks.map(({ days: _days, ...check }) => ({ ...check, url: `${baseUrl.replace(/\/$/, '')}/uptime/${check.id}`, target: check.url }))
    if (!input.check)
      return ok(summary)
    const wanted = input.check.trim().toLowerCase()
    const check = summary.find(c => String(c.id) === wanted || c.name.toLowerCase() === wanted)
    if (!check)
      return fail(`no check named ${input.check}. Checks: ${checks.map(c => c.name).join(', ') || 'none'}.`)
    const detail = await unwrap(api.uptime.checks[':id'].$get({ param: { id: String(check.id) } }))
    return ok({ ...check, incidents: detail.incidents, [`responsesPer${detail.bucketMinutes}Minutes`]: detail.responses })
  }))

  const propertyInput = z.string().min(1).describe('Search Console property: a domain like kinora.dev, a URL prefix, or an exact property from search_console_sites.')

  server.registerTool('search_console_sites', {
    title: 'List Search Console properties',
    description: 'Google Search Console properties sonar can read (sc-domain:… covers a domain and all its subdomains). Start here for the search_console_* tools.',
    inputSchema: {},
  }, () => guard(async () => ok(await unwrap(api['search-console'].sites.$get()))))

  server.registerTool('search_console_performance', {
    title: 'Google Search performance',
    description: 'Clicks, impressions, CTR and average position in Google Search for a property, like the Performance report: totals, and rows split by query, page, country, device, date or search appearance. Compared with the period just before by default (totals, and each row\'s previous values when not split by date). Days are Pacific time; the last 2 or 3 days are still incomplete.',
    inputSchema: {
      site: propertyInput,
      days: z.number().int().min(1).max(480).optional().describe('The last N days, today included (default 28). Ignored when startDate is set.'),
      startDate: z.string().optional().describe('YYYY-MM-DD, instead of days.'),
      endDate: z.string().optional().describe('YYYY-MM-DD, defaults to today.'),
      dimensions: z.array(z.enum(['query', 'page', 'country', 'device', 'date', 'searchAppearance'])).max(3).optional().describe('Split rows by these (none: totals only). E.g. [query] for top queries, [page] for top pages, [date] for a daily series.'),
      type: z.enum(['web', 'image', 'video', 'news', 'discover', 'googleNews']).optional().describe('Search type (default web).'),
      page: z.string().optional().describe('Only pages whose URL contains this.'),
      query: z.string().optional().describe('Only queries containing this.'),
      country: z.string().optional().describe('Only this country (ISO 3166-1 alpha-3, like fra or usa).'),
      device: z.enum(['desktop', 'mobile', 'tablet']).optional(),
      limit: z.number().int().min(1).max(1000).optional().describe('Maximum rows, by clicks (default 50).'),
      compare: z.boolean().optional().describe('Add the previous period (default true).'),
    },
  }, input => guard(async () => ok(await unwrap(api['search-console'].performance.$get({
    query: {
      site: input.site,
      ...(input.days && { days: String(input.days) }),
      ...(input.startDate && { startDate: input.startDate }),
      ...(input.endDate && { endDate: input.endDate }),
      ...(input.dimensions?.length && { dimensions: input.dimensions.join(',') }),
      ...(input.type && { type: input.type }),
      ...(input.page && { page: input.page }),
      ...(input.query && { query: input.query }),
      ...(input.country && { country: input.country }),
      ...(input.device && { device: input.device }),
      ...(input.limit && { limit: String(input.limit) }),
      ...(input.compare === false && { compare: 'false' }),
    },
  })))))

  server.registerTool('search_console_sitemaps', {
    title: 'Sitemaps in Search Console',
    description: 'Sitemaps submitted for a property: when Google last read them, errors and warnings, URLs submitted.',
    inputSchema: { site: propertyInput },
  }, input => guard(async () => ok(await unwrap(api['search-console'].sitemaps.$get({ query: { site: input.site } })))))

  server.registerTool('search_console_inspect_url', {
    title: 'Inspect a URL in Google\'s index',
    description: 'Google\'s view of one page, like URL Inspection in Search Console: indexed or not and why (coverage state), robots.txt and noindex, fetch result, last crawl, the canonical Google chose vs the page\'s own, the sitemaps and pages linking to it, mobile usability and rich results. Counts against a quota of 2000 inspections a day per property.',
    inputSchema: {
      url: z.url().describe('Full page URL.'),
      site: propertyInput.optional().describe('Property to inspect it in (default: the one covering the URL).'),
    },
  }, input => guard(async () => ok(await unwrap(api['search-console'].inspect.$get({ query: { url: input.url, ...(input.site && { site: input.site }) } })))))

  server.registerTool('search_console_index_audit', {
    title: 'Indexing audit of a site\'s sitemaps',
    description: 'Inspects every page of a property\'s submitted sitemaps (or the given ones) and tells which are indexed, which are not and why, and where Google chose another canonical. The API has no equivalent of the Page indexing report: this is how to check that the pages that matter are indexed. One inspection per URL, against 2000 a day per property.',
    inputSchema: {
      site: propertyInput,
      sitemaps: z.array(z.url()).optional().describe('Sitemap URLs (indexes are followed). Default: the sitemaps submitted in Search Console.'),
      limit: z.number().int().min(1).max(500).optional().describe('Maximum URLs inspected (default 200).'),
    },
  }, input => guard(async () => ok(await unwrap(api['search-console']['index-audit'].$get({
    query: { site: input.site, ...(input.sitemaps?.length && { sitemaps: input.sitemaps.join(',') }), ...(input.limit && { limit: String(input.limit) }) },
  })))))

  server.registerTool('server_metrics', {
    title: 'Server and container metrics',
    description: 'CPU, memory, disk, load and network of the VPS (from Vector on each one), and CPU and memory of their containers. Without a host: the latest values of every host. With a host: its history over the range (averaged buckets) and its containers, heaviest first. CPU is a share of the whole machine (0.5 = half of all cores), bytes are raw numbers, network and disk I/O in bytes per second.',
    inputSchema: {
      host: z.string().min(1).optional().describe('Host name (VPS, e.g. apps or ops), from a call without host.'),
      ...rangeInput('6h'),
    },
  }, input => guard(async () => {
    const hosts = await unwrap(api.servers.hosts.$get())
    if (!input.host)
      return ok(hosts.map(h => ({ ...h, url: `${baseUrl.replace(/\/$/, '')}/servers?host=${encodeURIComponent(h.host)}` })))
    if (!hosts.some(h => h.host === input.host))
      return fail(`no metrics from host ${input.host}. Hosts: ${hosts.map(h => h.host).join(', ') || 'none'}.`)
    const { from, to } = resolveRange(input, '6h')
    const detail = await unwrap(api.servers.hosts[':host'].$get({ param: { host: input.host }, query: { from: from.toISOString(), to: to.toISOString() } }))
    return ok({
      host: input.host,
      range: { from: from.toISOString(), to: to.toISOString() },
      url: `${baseUrl.replace(/\/$/, '')}/servers?host=${encodeURIComponent(input.host)}`,
      bucketSeconds: detail.bucketSeconds,
      series: detail.series,
      // The history of each container would flood the context: its latest values are enough here.
      containers: detail.containers.map(({ history: _history, ...c }) => c),
    })
  }))
}
