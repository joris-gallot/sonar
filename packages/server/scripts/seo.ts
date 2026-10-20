import { existsSync } from 'node:fs'
import process from 'node:process'
import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'

if (existsSync('.env'))
  process.loadEnvFile()

const envSchema = z.object({
  GOOGLE_APPLICATION_CREDENTIALS: z.string(),
})

const env = envSchema.parse(process.env)

const SITES_URL = 'https://www.googleapis.com/webmasters/v3/sites'
// A site can be listed with no real access yet (invited but not verified); skip those.
const USABLE_PERMISSIONS = new Set(['siteOwner', 'siteFullUser', 'siteRestrictedUser'])
// Search Console data is incomplete for the last 2-3 days; anchor the window before that lag.
const LAG_DAYS = 3
const PERIOD_DAYS = 7
const MOVERS_SHOWN = 10
// A mover needs this many impressions in at least one period, or ranking noise on rare queries dominates the report.
const MIN_IMPRESSIONS = 10

interface Row {
  keys?: string[]
  clicks: number
  impressions: number
  ctr: number
  position: number
}

function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function periodStart(endOffsetDays: number, periodOffset: number): { startDate: string, endDate: string } {
  const end = new Date()
  end.setUTCDate(end.getUTCDate() - endOffsetDays - periodOffset * PERIOD_DAYS)
  const start = new Date(end)
  start.setUTCDate(start.getUTCDate() - (PERIOD_DAYS - 1))
  return { startDate: toDateString(start), endDate: toDateString(end) }
}

async function get<T>(token: string, url: string): Promise<T> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok)
    throw new Error(`Search Console API error ${res.status}: ${await res.text()}`)
  return res.json() as Promise<T>
}

async function listSites(token: string): Promise<string[]> {
  const data = await get<{ siteEntry?: { siteUrl: string, permissionLevel: string }[] }>(token, SITES_URL)
  return (data.siteEntry ?? [])
    .filter(entry => USABLE_PERMISSIONS.has(entry.permissionLevel))
    .map(entry => entry.siteUrl)
}

async function query(token: string, siteUrl: string, body: Record<string, unknown>): Promise<Row[]> {
  const res = await fetch(`${SITES_URL}/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  if (!res.ok)
    throw new Error(`Search Console API error ${res.status}: ${await res.text()}`)
  const data = await res.json() as { rows?: Row[] }
  return data.rows ?? []
}

function formatDelta(current: number, previous: number, { percent = false, lowerIsBetter = false } = {}): string {
  const delta = current - previous
  if (Math.abs(delta) < (percent ? 0.0001 : 0.01))
    return '→'
  const better = lowerIsBetter ? delta < 0 : delta > 0
  const arrow = better ? '▲' : '▼'
  const value = percent ? `${(delta * 100).toFixed(1)}pp` : delta.toFixed(2)
  return `${arrow} ${delta > 0 ? '+' : ''}${value}`
}

function rowsByKey(rows: Row[]): Map<string, Row> {
  return new Map(rows.map(row => [row.keys?.[0] ?? '', row]))
}

function printMovers(title: string, current: Row[], previous: Row[]): void {
  const previousByKey = rowsByKey(previous)
  const movers = current
    .filter(row => row.clicks > 0 || row.impressions >= MIN_IMPRESSIONS)
    .map((row) => {
      const key = row.keys?.[0] ?? ''
      const before = previousByKey.get(key)
      return { key, row, before, positionDelta: before ? row.position - before.position : 0 }
    })
    .filter(m => m.before && m.before.impressions >= MIN_IMPRESSIONS)
    .sort((a, b) => b.positionDelta - a.positionDelta)

  const worst = movers.filter(m => m.positionDelta > 0).slice(-MOVERS_SHOWN).reverse()
  const best = movers.filter(m => m.positionDelta < 0).slice(0, MOVERS_SHOWN)

  console.log(`\n## ${title}: biggest position drops`)
  if (worst.length === 0)
    console.log('(none)')
  for (const m of worst)
    console.log(`  ${m.key}  pos ${m.before!.position.toFixed(1)} → ${m.row.position.toFixed(1)} (${formatDelta(m.row.position, m.before!.position, { lowerIsBetter: true })})`)

  console.log(`\n## ${title}: biggest position gains`)
  if (best.length === 0)
    console.log('(none)')
  for (const m of best)
    console.log(`  ${m.key}  pos ${m.before!.position.toFixed(1)} → ${m.row.position.toFixed(1)} (${formatDelta(m.row.position, m.before!.position, { lowerIsBetter: true })})`)
}

async function reportSite(token: string, siteUrl: string): Promise<void> {
  const current = periodStart(LAG_DAYS, 0)
  const previous = periodStart(LAG_DAYS, 1)

  const [currentTotal] = await query(token, siteUrl, { ...current, dimensions: [] })
  const [previousTotal] = await query(token, siteUrl, { ...previous, dimensions: [] })

  console.log(`\n${'='.repeat(60)}`)
  console.log(`Search Console report for ${siteUrl}`)
  console.log(`Current period:  ${current.startDate} to ${current.endDate}`)
  console.log(`Previous period: ${previous.startDate} to ${previous.endDate}\n`)

  if (!currentTotal || !previousTotal) {
    console.log('No data for one of the periods (new site, or nothing indexed yet).')
    return
  }

  console.log('## Overview')
  console.log(`  Clicks:      ${currentTotal.clicks} (${formatDelta(currentTotal.clicks, previousTotal.clicks)})`)
  console.log(`  Impressions: ${currentTotal.impressions} (${formatDelta(currentTotal.impressions, previousTotal.impressions)})`)
  console.log(`  CTR:         ${(currentTotal.ctr * 100).toFixed(2)}% (${formatDelta(currentTotal.ctr, previousTotal.ctr, { percent: true })})`)
  console.log(`  Avg position: ${currentTotal.position.toFixed(1)} (${formatDelta(currentTotal.position, previousTotal.position, { lowerIsBetter: true })})`)

  const [currentQueries, previousQueries, currentPages, previousPages] = await Promise.all([
    query(token, siteUrl, { ...current, dimensions: ['query'], rowLimit: 1000 }),
    query(token, siteUrl, { ...previous, dimensions: ['query'], rowLimit: 1000 }),
    query(token, siteUrl, { ...current, dimensions: ['page'], rowLimit: 1000 }),
    query(token, siteUrl, { ...previous, dimensions: ['page'], rowLimit: 1000 }),
  ])

  printMovers('Queries', currentQueries, previousQueries)
  printMovers('Pages', currentPages, previousPages)
}

async function main(): Promise<void> {
  const auth = new GoogleAuth({
    keyFile: env.GOOGLE_APPLICATION_CREDENTIALS,
    scopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
  })
  const client = await auth.getClient()
  const token = (await client.getAccessToken()).token
  if (!token)
    throw new Error('Could not obtain an access token')

  const sites = await listSites(token)
  if (sites.length === 0) {
    console.log('No Search Console site is shared with this service account yet.')
    return
  }

  for (const siteUrl of sites)
    await reportSite(token, siteUrl)
}

main().catch((err: unknown) => {
  console.error(err)
  process.exit(1)
})
