import { Hono } from 'hono'
import { z } from 'zod'
import { checkStats, createCheck, dailyBars, deleteCheck, getCheck, listChecks, listIncidents, responseTimes, updateCheck } from '../uptime/store.ts'
import { validJson, validQuery } from './validate.ts'

const DAYS = 30
const BUCKET_MINUTES = 15
const INCIDENTS = 20

const idParam = z.coerce.number().int().positive()

const checkSchema = z.object({
  name: z.string().trim().min(1).max(100),
  url: z.url({ protocol: /^https?$/ }).max(2000),
  intervalSeconds: z.number().int().min(30).max(3600),
  timeoutSeconds: z.number().int().min(1).max(60),
}).refine(c => c.timeoutSeconds < c.intervalSeconds, { message: 'The timeout must be shorter than the interval.' })

// Days are the viewer's: a bar is a day where they live.
const tzQuery = z.object({
  tz: z.string().max(64).refine((tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz }).format()
      return true
    }
    catch {
      return false
    }
  }, 'Unknown time zone').default('UTC'),
})

function duplicate(err: unknown): boolean {
  return (err as { cause?: { code?: string } }).cause?.code === '23505'
}

export const uptimeApi = new Hono()
  .get('/checks', validQuery(tzQuery), async (c) => {
    const { tz } = c.req.valid('query')
    const [checks, { stats, latest }, bars] = await Promise.all([listChecks(), checkStats(), dailyBars(DAYS, tz)])
    return c.json(checks.map((check) => {
      const last = latest.get(check.id)
      return {
        id: check.id,
        name: check.name,
        url: check.url,
        intervalSeconds: check.intervalSeconds,
        timeoutSeconds: check.timeoutSeconds,
        status: check.status,
        statusSince: check.statusSince,
        lastCheckedAt: check.lastCheckedAt,
        last: last ? { status: last.status, responseMs: last.responseMs, httpStatus: last.httpStatus, error: last.error, services: last.services } : null,
        uptime24h: stats.get(check.id)?.uptime24h ?? null,
        uptime30d: stats.get(check.id)?.uptime30d ?? null,
        avgResponseMs: stats.get(check.id)?.avgResponseMs ?? null,
        days: bars.get(check.id) ?? [],
      }
    }), 200)
  })
  .get('/checks/:id', async (c) => {
    const id = idParam.safeParse(c.req.param('id'))
    const check = id.success && await getCheck(id.data)
    if (!check)
      return c.json({ error: 'Not found' }, 404)
    const [responses, incidents] = await Promise.all([responseTimes(check.id, BUCKET_MINUTES), listIncidents(check.id, INCIDENTS)])
    return c.json({ bucketMinutes: BUCKET_MINUTES, responses, incidents }, 200)
  })
  .post('/checks', validJson(checkSchema), async (c) => {
    const input = c.req.valid('json')
    try {
      return c.json(await createCheck(input), 201)
    }
    catch (err) {
      if (duplicate(err))
        return c.json({ error: `A check named “${input.name}” already exists.` }, 409)
      throw err
    }
  })
  .put('/checks/:id', validJson(checkSchema), async (c) => {
    const id = idParam.safeParse(c.req.param('id'))
    const input = c.req.valid('json')
    try {
      const check = id.success && await updateCheck(id.data, input)
      if (!check)
        return c.json({ error: 'Not found' }, 404)
      return c.json(check, 200)
    }
    catch (err) {
      if (duplicate(err))
        return c.json({ error: `A check named “${input.name}” already exists.` }, 409)
      throw err
    }
  })
  .delete('/checks/:id', async (c) => {
    const id = idParam.safeParse(c.req.param('id'))
    if (!id.success || !await deleteCheck(id.data))
      return c.json({ error: 'Not found' }, 404)
    return c.json({ ok: true }, 200)
  })
