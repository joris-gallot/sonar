import type { AnalyticsFilter, AnalyticsRow, Inspection, SearchConsole } from './google.ts'

// A site can be listed with no real access yet (invited but not verified).
const USABLE_PERMISSIONS = new Set(['siteOwner', 'siteFullUser', 'siteRestrictedUser'])
// Search Console counts days in Pacific time.
const GSC_TIME_ZONE = 'America/Los_Angeles'
const DAY_MS = 86_400_000
// Stays well under the URL Inspection API's 600 calls a minute.
const INSPECT_CONCURRENCY = 5
// Previous period rows fetched to look up each current row's earlier values.
const COMPARE_ROW_LIMIT = 5000

export const DIMENSIONS = ['query', 'page', 'country', 'device', 'date', 'searchAppearance'] as const
export const SEARCH_TYPES = ['web', 'image', 'video', 'news', 'discover', 'googleNews'] as const

export class NotFoundError extends Error {}

export async function usableSites(gsc: SearchConsole): Promise<string[]> {
  return (await gsc.sites()).filter(s => USABLE_PERMISSIONS.has(s.permissionLevel)).map(s => s.siteUrl)
}

function bareHost(value: string): string {
  return value.trim().toLowerCase().replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/\/+$/, '').replace(/^www\./, '')
}

/** A property from what an agent would type: `kinora.dev`, `https://kinora.dev/` or the exact `sc-domain:kinora.dev`. */
export function resolveSite(sites: string[], wanted: string): string {
  if (sites.includes(wanted))
    return wanted
  const host = bareHost(wanted)
  const matches = sites.filter(s => bareHost(s) === host)
  const match = matches.find(s => s.startsWith('sc-domain:')) ?? matches[0]
  if (!match)
    throw new NotFoundError(`no Search Console property for ${wanted}. Properties: ${sites.join(', ') || 'none (add the service account as a user of the property)'}.`)
  return match
}

/** The property covering a page: a domain property covers its subdomains, a URL-prefix one the URLs under it. */
export function siteForUrl(sites: string[], url: string): string {
  const host = new URL(url).hostname.toLowerCase()
  const domain = sites.find((s) => {
    if (!s.startsWith('sc-domain:'))
      return false
    const d = s.slice('sc-domain:'.length).toLowerCase()
    return host === d || host.endsWith(`.${d}`)
  })
  const prefix = sites.filter(s => !s.startsWith('sc-domain:') && url.startsWith(s)).sort((a, b) => b.length - a.length)[0]
  const site = domain ?? prefix
  if (!site)
    throw new NotFoundError(`no Search Console property covers ${url}. Properties: ${sites.join(', ') || 'none'}.`)
  return site
}

function pacificDay(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: GSC_TIME_ZONE }).format(date)
}

function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

export interface Period { startDate: string, endDate: string }

/** The requested period (the last `days` days by default) and the one of the same length just before. */
export function periods(input: { days?: number, startDate?: string, endDate?: string }, now = new Date()): { current: Period, previous: Period } {
  const endDate = input.endDate ?? pacificDay(now)
  const startDate = input.startDate ?? shiftDay(endDate, -((input.days ?? 28) - 1))
  if (startDate > endDate)
    throw new RangeError(`startDate ${startDate} is after endDate ${endDate}.`)
  const length = Math.round((Date.parse(endDate) - Date.parse(startDate)) / DAY_MS) + 1
  return { current: { startDate, endDate }, previous: { startDate: shiftDay(startDate, -length), endDate: shiftDay(startDate, -1) } }
}

function metrics(row: AnalyticsRow) {
  return { clicks: row.clicks, impressions: row.impressions, ctr: Math.round(row.ctr * 10_000) / 10_000, position: Math.round(row.position * 10) / 10 }
}

export interface PerformanceInput {
  site: string
  days?: number
  startDate?: string
  endDate?: string
  dimensions: (typeof DIMENSIONS)[number][]
  type: (typeof SEARCH_TYPES)[number]
  page?: string
  query?: string
  country?: string
  device?: string
  limit: number
  compare: boolean
}

export async function performance(gsc: SearchConsole, input: PerformanceInput, now = new Date()) {
  const site = resolveSite(await usableSites(gsc), input.site)
  const { current, previous } = periods(input, now)
  const filters: AnalyticsFilter[] = [
    ...(input.page ? [{ dimension: 'page', operator: 'contains' as const, expression: input.page }] : []),
    ...(input.query ? [{ dimension: 'query', operator: 'contains' as const, expression: input.query }] : []),
    ...(input.country ? [{ dimension: 'country', operator: 'equals' as const, expression: input.country.toLowerCase() }] : []),
    ...(input.device ? [{ dimension: 'device', operator: 'equals' as const, expression: input.device.toUpperCase() }] : []),
  ]
  const base = { dimensions: input.dimensions, type: input.type, filters }
  // Comparing dates with dates of another period means nothing: only totals are compared then.
  const compareRows = input.compare && input.dimensions.length > 0 && !input.dimensions.includes('date')
  const [totals, previousTotals, rows, previousRows] = await Promise.all([
    gsc.query(site, { ...base, ...current, dimensions: [], rowLimit: 1 }),
    input.compare ? gsc.query(site, { ...base, ...previous, dimensions: [], rowLimit: 1 }) : Promise.resolve([]),
    input.dimensions.length ? gsc.query(site, { ...base, ...current, rowLimit: input.limit }) : Promise.resolve([]),
    compareRows ? gsc.query(site, { ...base, ...previous, rowLimit: Math.max(input.limit, COMPARE_ROW_LIMIT) }) : Promise.resolve([]),
  ])
  const before = new Map(previousRows.map(row => [JSON.stringify(row.keys), row]))
  const empty = { clicks: 0, impressions: 0, ctr: 0, position: 0 }
  return {
    site,
    type: input.type,
    period: current,
    totals: totals[0] ? metrics(totals[0]) : empty,
    ...(input.compare && { previousPeriod: previous, previousTotals: previousTotals[0] ? metrics(previousTotals[0]) : empty }),
    ...(input.dimensions.length && {
      rows: rows.map((row) => {
        const prev = compareRows ? before.get(JSON.stringify(row.keys)) : undefined
        return {
          ...Object.fromEntries(input.dimensions.map((d, i) => [d, row.keys?.[i]])),
          ...metrics(row),
          ...(compareRows && { previous: prev ? metrics(prev) : null }),
        }
      }),
    }),
  }
}

export async function sitemaps(gsc: SearchConsole, wanted: string) {
  const site = resolveSite(await usableSites(gsc), wanted)
  const list = await gsc.sitemaps(site)
  return {
    site,
    // Google no longer fills `indexed` (always 0): search_console_index_audit has the real figure.
    sitemaps: list.map(s => ({ ...s, contents: s.contents?.map(({ indexed: _indexed, ...c }) => c) })),
  }
}

export async function inspect(gsc: SearchConsole, url: string, wanted?: string) {
  const sites = await usableSites(gsc)
  const site = wanted ? resolveSite(sites, wanted) : siteForUrl(sites, url)
  return { site, url, ...summarizeInspection(await gsc.inspect(site, url)) }
}

// Google answers `*_UNSPECIFIED` for what it doesn't know yet (never crawled): noise for an agent.
function known(value: string | undefined): string | undefined {
  return value?.endsWith('_UNSPECIFIED') ? undefined : value
}

function summarizeInspection(result: Inspection) {
  const status = result.indexStatusResult ?? {}
  return {
    verdict: known(status.verdict),
    coverageState: status.coverageState,
    indexingState: known(status.indexingState),
    robotsTxtState: known(status.robotsTxtState),
    pageFetchState: known(status.pageFetchState),
    lastCrawlTime: status.lastCrawlTime,
    crawledAs: known(status.crawledAs),
    googleCanonical: status.googleCanonical,
    userCanonical: status.userCanonical,
    sitemaps: status.sitemap,
    referringUrls: status.referringUrls,
    mobileUsability: known(result.mobileUsabilityResult?.verdict),
    richResults: result.richResultsResult && {
      verdict: result.richResultsResult.verdict,
      items: result.richResultsResult.detectedItems?.map(d => ({
        type: d.richResultType,
        issues: d.items?.flatMap(i => i.issues?.map(issue => `${issue.severity}: ${issue.issueMessage}`) ?? []),
      })),
    },
    inspectionLink: result.inspectionResultLink,
  }
}

function decodeXml(text: string): string {
  return text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, '\'').trim()
}

/** The `<loc>`s of a sitemap, and whether they are pages or other sitemaps. */
export function parseSitemap(xml: string): { index: boolean, locs: string[] } {
  return {
    index: /<sitemapindex[\s>]/.test(xml),
    locs: [...xml.matchAll(/<loc>([\s\S]*?)<\/loc>/g)].map(m => decodeXml(m[1]!)),
  }
}

/** Page URLs of sitemaps, following sitemap indexes, at most `max`. */
export async function sitemapUrls(roots: string[], max: number, fetch: typeof globalThis.fetch = globalThis.fetch) {
  const queue = [...roots]
  const seen = new Set<string>()
  const urls = new Set<string>()
  const failed: string[] = []
  while (queue.length && urls.size < max) {
    const sitemap = queue.shift()!
    if (seen.has(sitemap))
      continue
    seen.add(sitemap)
    const res = await fetch(sitemap).catch(() => undefined)
    if (!res?.ok) {
      failed.push(`${sitemap} (${res ? `HTTP ${res.status}` : 'unreachable'})`)
      continue
    }
    const { index, locs } = parseSitemap(await res.text())
    if (index)
      queue.push(...locs)
    else
      locs.forEach(loc => urls.add(loc))
  }
  return { urls: [...urls].slice(0, max), truncated: urls.size > max || queue.length > 0, failed }
}

async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = Array.from({ length: items.length })
  let next = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i]!)
    }
  }))
  return results
}

/** Inspects every page of the property's sitemaps (or the given ones): which are indexed, and why the others aren't. */
export async function indexAudit(gsc: SearchConsole, input: { site: string, sitemaps?: string[], limit: number }, fetch: typeof globalThis.fetch = globalThis.fetch) {
  const site = resolveSite(await usableSites(gsc), input.site)
  const roots = input.sitemaps?.length ? input.sitemaps : (await gsc.sitemaps(site)).map(s => s.path)
  if (!roots.length)
    throw new NotFoundError(`${site} has no sitemap submitted: pass the sitemap URLs to audit.`)
  const { urls, truncated, failed } = await sitemapUrls(roots, input.limit, fetch)
  const results = await mapPool(urls, INSPECT_CONCURRENCY, async (url) => {
    try {
      return { url, status: (await gsc.inspect(site, url)).indexStatusResult ?? {} }
    }
    catch (err) {
      return { url, error: err instanceof Error ? err.message : String(err) }
    }
  })
  let indexed = 0
  const byState: Record<string, number> = {}
  const notIndexed = []
  const otherCanonical = []
  const errors = []
  for (const r of results) {
    if ('error' in r) {
      errors.push({ url: r.url, error: r.error })
      continue
    }
    const s = r.status
    const state = s.coverageState ?? 'Unknown'
    byState[state] = (byState[state] ?? 0) + 1
    if (s.verdict === 'PASS')
      indexed++
    else
      notIndexed.push({ url: r.url, coverageState: state, ...(s.lastCrawlTime && { lastCrawlTime: s.lastCrawlTime }), ...(s.robotsTxtState === 'DISALLOWED' && { robotsTxt: 'blocked' }), ...(known(s.indexingState) && s.indexingState !== 'INDEXING_ALLOWED' && { indexingState: s.indexingState }) })
    if (s.googleCanonical && s.googleCanonical !== r.url)
      otherCanonical.push({ url: r.url, googleCanonical: s.googleCanonical, ...(s.userCanonical && { userCanonical: s.userCanonical }) })
  }
  return {
    site,
    sitemaps: roots,
    inspected: urls.length,
    indexed,
    byState,
    notIndexed,
    ...(otherCanonical.length && { otherCanonical }),
    ...(errors.length && { errors }),
    ...(failed.length && { unreadableSitemaps: failed }),
    ...(truncated && { truncated: `only the first ${input.limit} URLs were inspected` }),
  }
}
