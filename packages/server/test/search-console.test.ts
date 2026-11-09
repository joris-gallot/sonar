import type { AnalyticsQuery, Inspection, SearchConsole } from '../src/search-console/google.ts'
import { describe, expect, it } from 'vitest'
import { searchConsoleApi } from '../src/api/search-console.ts'
import { indexAudit, parseSitemap, performance, periods, resolveSite, siteForUrl, sitemaps } from '../src/search-console/report.ts'

const SITES = ['sc-domain:kinora.dev', 'https://reviu.app/']

function fakeGsc(overrides: Partial<SearchConsole> = {}): SearchConsole {
  return {
    sites: async () => [
      ...SITES.map(siteUrl => ({ siteUrl, permissionLevel: 'siteFullUser' })),
      { siteUrl: 'sc-domain:pending.dev', permissionLevel: 'siteUnverifiedUser' },
    ],
    query: async () => [],
    sitemaps: async () => [],
    inspect: async () => ({}),
    ...overrides,
  }
}

describe('resolveSite', () => {
  it('accepts a bare domain, a URL or the exact property', () => {
    expect(resolveSite(SITES, 'kinora.dev')).toBe('sc-domain:kinora.dev')
    expect(resolveSite(SITES, 'https://www.kinora.dev/')).toBe('sc-domain:kinora.dev')
    expect(resolveSite(SITES, 'reviu.app')).toBe('https://reviu.app/')
    expect(resolveSite(SITES, 'https://reviu.app/')).toBe('https://reviu.app/')
  })

  it('names the readable properties when none matches', () => {
    expect(() => resolveSite(SITES, 'other.dev')).toThrow('Properties: sc-domain:kinora.dev, https://reviu.app/')
  })
})

describe('siteForUrl', () => {
  it('finds the domain property of a subdomain, or the URL prefix', () => {
    expect(siteForUrl(SITES, 'https://docs.kinora.dev/guides/mcp/')).toBe('sc-domain:kinora.dev')
    expect(siteForUrl(SITES, 'https://reviu.app/pricing')).toBe('https://reviu.app/')
    expect(() => siteForUrl(SITES, 'https://notkinora.dev/')).toThrow('no Search Console property covers')
  })
})

describe('periods', () => {
  it('counts the last days in Pacific time, with the same length before', () => {
    // 06:00 UTC is still the previous day in California.
    expect(periods({ days: 7 }, new Date('2026-11-09T06:00:00Z'))).toEqual({
      current: { startDate: '2026-11-02', endDate: '2026-11-08' },
      previous: { startDate: '2026-10-26', endDate: '2026-11-01' },
    })
    expect(periods({ startDate: '2026-10-01', endDate: '2026-10-31' }).previous).toEqual({ startDate: '2026-08-31', endDate: '2026-09-30' })
    expect(() => periods({ startDate: '2026-11-02', endDate: '2026-11-01' })).toThrow(RangeError)
  })
})

describe('performance', () => {
  it('adds each row\'s previous values and the totals of both periods', async () => {
    const queries: AnalyticsQuery[] = []
    const gsc = fakeGsc({
      query: async (_site, q) => {
        queries.push(q)
        const previous = q.startDate < '2026-10-01'
        if (!q.dimensions.length)
          return [{ clicks: previous ? 5 : 10, impressions: 100, ctr: 0.123456, position: 7.26 }]
        return previous
          ? [{ keys: ['playwright dashboard'], clicks: 4, impressions: 40, ctr: 0.1, position: 10.1 }]
          : [{ keys: ['playwright dashboard'], clicks: 1, impressions: 110, ctr: 0.0091, position: 8.4 }, { keys: ['new query'], clicks: 0, impressions: 3, ctr: 0, position: 30 }]
      },
    })

    const result = await performance(gsc, { site: 'kinora.dev', startDate: '2026-10-01', endDate: '2026-10-28', dimensions: ['query'], type: 'web', page: '/blog', device: 'mobile', limit: 10, compare: true })

    expect(result.site).toBe('sc-domain:kinora.dev')
    expect(result.totals).toEqual({ clicks: 10, impressions: 100, ctr: 0.1235, position: 7.3 })
    expect(result.previousTotals?.clicks).toBe(5)
    expect(result.rows).toEqual([
      { query: 'playwright dashboard', clicks: 1, impressions: 110, ctr: 0.0091, position: 8.4, previous: { clicks: 4, impressions: 40, ctr: 0.1, position: 10.1 } },
      { query: 'new query', clicks: 0, impressions: 3, ctr: 0, position: 30, previous: null },
    ])
    expect(queries[0]!.filters).toEqual([
      { dimension: 'page', operator: 'contains', expression: '/blog' },
      { dimension: 'device', operator: 'equals', expression: 'MOBILE' },
    ])
  })

  it('does not compare rows split by date', async () => {
    const gsc = fakeGsc({ query: async (_site, q) => q.dimensions.length ? [{ keys: ['2026-10-01'], clicks: 1, impressions: 2, ctr: 0.5, position: 3 }] : [] })
    const result = await performance(gsc, { site: 'kinora.dev', days: 7, dimensions: ['date'], type: 'web', limit: 10, compare: true })
    expect(result.rows).toEqual([{ date: '2026-10-01', clicks: 1, impressions: 2, ctr: 0.5, position: 3 }])
  })
})

describe('sitemaps', () => {
  it('drops the indexed count Google always reports as 0', async () => {
    const gsc = fakeGsc({ sitemaps: async () => [{ path: 'https://kinora.dev/sitemap-index.xml', errors: '0', contents: [{ type: 'web', submitted: '20', indexed: '0' }] }] })
    expect((await sitemaps(gsc, 'kinora.dev')).sitemaps).toEqual([{ path: 'https://kinora.dev/sitemap-index.xml', errors: '0', contents: [{ type: 'web', submitted: '20' }] }])
  })
})

describe('parseSitemap', () => {
  it('reads urlsets and indexes, decoding entities', () => {
    expect(parseSitemap('<urlset><url><loc>https://a.dev/?x=1&amp;y=2</loc></url></urlset>')).toEqual({ index: false, locs: ['https://a.dev/?x=1&y=2'] })
    expect(parseSitemap('<sitemapindex xmlns="x"><sitemap><loc><![CDATA[https://a.dev/sitemap-0.xml]]></loc></sitemap></sitemapindex>')).toEqual({ index: true, locs: ['https://a.dev/sitemap-0.xml'] })
  })
})

describe('indexAudit', () => {
  it('follows sitemap indexes, inspects each page and groups the results', async () => {
    const xml: Record<string, string> = {
      'https://kinora.dev/sitemap-index.xml': '<sitemapindex><sitemap><loc>https://kinora.dev/sitemap-0.xml</loc></sitemap></sitemapindex>',
      'https://kinora.dev/sitemap-0.xml': '<urlset><url><loc>https://kinora.dev/</loc></url><url><loc>https://kinora.dev/contact</loc></url><url><loc>https://kinora.dev/vs</loc></url><url><loc>https://kinora.dev/broken</loc></url></urlset>',
    }
    const fetch = (async (url: string) => xml[url] ? new Response(xml[url]) : new Response('', { status: 404 })) as typeof globalThis.fetch
    const results: Record<string, Inspection> = {
      'https://kinora.dev/': { indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed' } },
      'https://kinora.dev/contact': { indexStatusResult: { verdict: 'NEUTRAL', coverageState: 'URL is unknown to Google', indexingState: 'INDEXING_STATE_UNSPECIFIED' } },
      'https://kinora.dev/vs': { indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed', googleCanonical: 'https://kinora.dev/vs/', userCanonical: 'https://kinora.dev/vs' } },
    }
    const gsc = fakeGsc({
      sitemaps: async () => [{ path: 'https://kinora.dev/sitemap-index.xml' }],
      inspect: async (site, url) => {
        expect(site).toBe('sc-domain:kinora.dev')
        if (!results[url])
          throw new Error('Quota exceeded')
        return results[url]
      },
    })

    expect(await indexAudit(gsc, { site: 'kinora.dev', limit: 200 }, fetch)).toEqual({
      site: 'sc-domain:kinora.dev',
      sitemaps: ['https://kinora.dev/sitemap-index.xml'],
      inspected: 4,
      indexed: 2,
      byState: { 'Submitted and indexed': 2, 'URL is unknown to Google': 1 },
      notIndexed: [{ url: 'https://kinora.dev/contact', coverageState: 'URL is unknown to Google' }],
      otherCanonical: [{ url: 'https://kinora.dev/vs', googleCanonical: 'https://kinora.dev/vs/', userCanonical: 'https://kinora.dev/vs' }],
      errors: [{ url: 'https://kinora.dev/broken', error: 'Quota exceeded' }],
    })
  })

  it('needs a sitemap', async () => {
    await expect(indexAudit(fakeGsc(), { site: 'kinora.dev', limit: 10 })).rejects.toThrow('has no sitemap submitted')
  })
})

describe('search console API', () => {
  it('answers 503 without a service account, 404 for an unknown property and 400 for bad input', async () => {
    expect((await searchConsoleApi(null).request('/sites')).status).toBe(503)

    const api = searchConsoleApi(fakeGsc())
    expect(await (await api.request('/sites')).json()).toEqual({ sites: SITES })
    expect((await api.request('/sitemaps?site=other.dev')).status).toBe(404)
    expect((await api.request('/performance?site=kinora.dev&dimensions=keyword')).status).toBe(400)
    expect((await api.request('/performance?site=kinora.dev&startDate=2026-11-02&endDate=2026-11-01')).status).toBe(400)
  })
})
