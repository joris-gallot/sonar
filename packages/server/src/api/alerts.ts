import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { alertEngine, recentAlertEvents } from '../alerts/index.ts'
import { db } from '../db/index.ts'
import { alertRule } from '../db/schemas/index.ts'
import { validJson, validQuery } from './validate.ts'

const filtersSchema = z.object({
  services: z.array(z.string().min(1)).max(50).optional(),
  hosts: z.array(z.string().min(1)).max(50).optional(),
  minLevel: z.number().int().optional(),
  search: z.string().trim().max(200).optional(),
})

const ruleSchema = z.object({
  name: z.string().trim().min(1).max(100),
  enabled: z.boolean(),
  kind: z.enum(['threshold', 'silence', 'metric']),
  metric: z.enum(['cpu', 'memory', 'disk', 'silent']).nullish(),
  filters: filtersSchema,
  threshold: z.number().int().min(1).max(100_000),
  windowMinutes: z.number().int().min(1).max(1440),
  cooldownMinutes: z.number().int().min(0).max(1440),
}).refine(rule => rule.kind !== 'silence' || rule.filters.services?.length === 1, {
  message: 'A silence rule watches exactly one service',
  path: ['filters', 'services'],
}).refine(rule => (rule.kind === 'metric') === !!rule.metric, {
  message: 'A server alert watches one metric, and only server alerts do',
  path: ['metric'],
}).refine(rule => rule.kind !== 'metric' || rule.metric === 'silent' || rule.threshold <= 100, {
  message: 'The threshold is a percentage, at most 100',
  path: ['threshold'],
}).transform(rule => ({ ...rule, metric: rule.kind === 'metric' ? rule.metric! : null }))

export const alertsApi = new Hono()
  .get('/rules', async c => c.json(await db.select().from(alertRule).orderBy(alertRule.createdAt), 200))
  .post('/rules', validJson(ruleSchema), async (c) => {
    const [created] = await db.insert(alertRule).values({ id: randomUUID(), ...c.req.valid('json') }).returning()
    await alertEngine.reload()
    return c.json(created!, 201)
  })
  .put('/rules/:id', validJson(ruleSchema), async (c) => {
    const [updated] = await db.update(alertRule).set(c.req.valid('json')).where(eq(alertRule.id, c.req.param('id'))).returning()
    if (!updated)
      return c.json({ error: 'This rule no longer exists.' }, 404)
    await alertEngine.reload()
    return c.json(updated, 200)
  })
  .delete('/rules/:id', async (c) => {
    const [deleted] = await db.delete(alertRule).where(eq(alertRule.id, c.req.param('id'))).returning({ id: alertRule.id })
    if (!deleted)
      return c.json({ error: 'This rule no longer exists.' }, 404)
    await alertEngine.reload()
    return c.json({ ok: true }, 200)
  })
  .get('/events', validQuery(z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) })), async (c) => {
    return c.json(await recentAlertEvents(c.req.valid('query').limit), 200)
  })
