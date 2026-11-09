import { GoogleAuth } from 'google-auth-library'

const SITES_URL = 'https://www.googleapis.com/webmasters/v3/sites'
const INSPECT_URL = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect'

export interface ServiceAccount {
  client_email: string
  private_key: string
}

export interface SiteEntry {
  siteUrl: string
  permissionLevel: string
}

export interface AnalyticsRow {
  keys?: string[]
  clicks: number
  impressions: number
  ctr: number
  position: number
}

export interface AnalyticsFilter {
  dimension: string
  operator: 'contains' | 'equals' | 'notContains' | 'notEquals' | 'includingRegex' | 'excludingRegex'
  expression: string
}

export interface AnalyticsQuery {
  startDate: string
  endDate: string
  dimensions: string[]
  type: string
  filters: AnalyticsFilter[]
  rowLimit: number
}

export interface Sitemap {
  path: string
  lastSubmitted?: string
  lastDownloaded?: string
  isPending?: boolean
  isSitemapsIndex?: boolean
  errors?: string
  warnings?: string
  contents?: { type: string, submitted?: string, indexed?: string }[]
}

export interface IndexStatus {
  verdict?: string
  coverageState?: string
  robotsTxtState?: string
  indexingState?: string
  pageFetchState?: string
  lastCrawlTime?: string
  crawledAs?: string
  googleCanonical?: string
  userCanonical?: string
  sitemap?: string[]
  referringUrls?: string[]
}

export interface Inspection {
  inspectionResultLink?: string
  indexStatusResult?: IndexStatus
  mobileUsabilityResult?: { verdict?: string, issues?: { message?: string }[] }
  richResultsResult?: { verdict?: string, detectedItems?: { richResultType?: string, items?: { name?: string, issues?: { issueMessage?: string, severity?: string }[] }[] }[] }
}

/** The Search Console API calls sonar makes, read-only. */
export interface SearchConsole {
  sites: () => Promise<SiteEntry[]>
  query: (site: string, query: AnalyticsQuery) => Promise<AnalyticsRow[]>
  sitemaps: (site: string) => Promise<Sitemap[]>
  inspect: (site: string, url: string) => Promise<Inspection>
}

export class SearchConsoleError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

function siteUrl(site: string): string {
  return `${SITES_URL}/${encodeURIComponent(site)}`
}

export function createSearchConsole(account: ServiceAccount, fetch: typeof globalThis.fetch = globalThis.fetch): SearchConsole {
  // Caches the token and refreshes it before it expires.
  const auth = new GoogleAuth({ credentials: account, scopes: ['https://www.googleapis.com/auth/webmasters.readonly'] })

  async function call<T>(url: string, body?: unknown): Promise<T> {
    const token = await auth.getAccessToken()
    const res = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
    const json = await res.json().catch(() => undefined) as { error?: { message?: string } } | undefined
    if (!res.ok)
      throw new SearchConsoleError(`Search Console API: ${json?.error?.message ?? `HTTP ${res.status}`}`, res.status)
    return json as T
  }

  return {
    sites: async () => (await call<{ siteEntry?: SiteEntry[] }>(SITES_URL)).siteEntry ?? [],
    query: async (site, query) => (await call<{ rows?: AnalyticsRow[] }>(`${siteUrl(site)}/searchAnalytics/query`, {
      startDate: query.startDate,
      endDate: query.endDate,
      dimensions: query.dimensions,
      type: query.type,
      rowLimit: query.rowLimit,
      // Includes the last days' fresh, still incomplete data, like the UI.
      dataState: 'all',
      ...(query.filters.length && { dimensionFilterGroups: [{ groupType: 'and', filters: query.filters }] }),
    })).rows ?? [],
    sitemaps: async site => (await call<{ sitemap?: Sitemap[] }>(`${siteUrl(site)}/sitemaps`)).sitemap ?? [],
    inspect: async (site, url) => (await call<{ inspectionResult: Inspection }>(INSPECT_URL, { inspectionUrl: url, siteUrl: site })).inspectionResult,
  }
}
