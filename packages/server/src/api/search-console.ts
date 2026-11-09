import type { Context } from 'hono'
import type { SearchConsole } from '../search-console/google.ts'
import { Hono } from 'hono'
import { z } from 'zod'
import { SearchConsoleError } from '../search-console/google.ts'
import { DIMENSIONS, indexAudit, inspect, NotFoundError, performance, SEARCH_TYPES, sitemaps, usableSites } from '../search-console/report.ts'
import { validQuery } from './validate.ts'

// Each inspected URL is one call of the URL Inspection API's 2000 a day per property.
const MAX_AUDIT_URLS = 500

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected a YYYY-MM-DD date')
const list = z.string().optional().transform(v => v?.split(',').map(s => s.trim()).filter(Boolean) ?? [])

const performanceQuery = z.object({
  site: z.string().min(1),
  days: z.coerce.number().int().min(1).max(480).optional(),
  startDate: day.optional(),
  endDate: day.optional(),
  dimensions: list.pipe(z.array(z.enum(DIMENSIONS)).max(3)),
  type: z.enum(SEARCH_TYPES).default('web'),
  page: z.string().optional(),
  query: z.string().optional(),
  country: z.string().regex(/^[a-z]{3}$/i, 'Expected an ISO 3166-1 alpha-3 country code').optional(),
  device: z.enum(['desktop', 'mobile', 'tablet']).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(50),
  compare: z.enum(['true', 'false']).default('true').transform(v => v === 'true'),
})

/** Read-only Search Console data (performance, sitemaps, indexing); `gsc` is null when no service account is set. */
export function searchConsoleApi(gsc: SearchConsole | null) {
  async function run<T>(c: Context, fn: (gsc: SearchConsole) => Promise<T>) {
    if (!gsc)
      return c.json({ error: 'Search Console is not configured: set GOOGLE_SERVICE_ACCOUNT_JSON.' }, 503)
    try {
      return c.json(await fn(gsc) as object, 200)
    }
    catch (err) {
      if (err instanceof NotFoundError)
        return c.json({ error: err.message }, 404)
      if (err instanceof RangeError)
        return c.json({ error: err.message }, 400)
      if (err instanceof SearchConsoleError)
        return c.json({ error: err.message }, 502)
      throw err
    }
  }

  return new Hono()
    .get('/sites', c => run(c, async gsc => ({ sites: await usableSites(gsc) })))
    .get('/performance', validQuery(performanceQuery), c => run(c, gsc => performance(gsc, c.req.valid('query'))))
    .get('/sitemaps', validQuery(z.object({ site: z.string().min(1) })), c => run(c, gsc => sitemaps(gsc, c.req.valid('query').site)))
    .get('/inspect', validQuery(z.object({ url: z.url({ protocol: /^https?$/ }), site: z.string().min(1).optional() })), (c) => {
      const { url, site } = c.req.valid('query')
      return run(c, gsc => inspect(gsc, url, site))
    })
    .get('/index-audit', validQuery(z.object({
      site: z.string().min(1),
      sitemaps: list.pipe(z.array(z.url({ protocol: /^https?$/ }))),
      limit: z.coerce.number().int().min(1).max(MAX_AUDIT_URLS).default(200),
    })), c => run(c, gsc => indexAudit(gsc, c.req.valid('query'))))
}
