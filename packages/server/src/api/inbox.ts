import { Hono } from 'hono'
import { z } from 'zod'
import { createKaneoTask, getDefaultProjects, getKaneoConnection, KaneoError, listKaneoProjects } from '../inbox/kaneo.ts'
import { getItem, inboxSummary, listItems, updateItem } from '../inbox/store.ts'
import { validJson, validQuery } from './validate.ts'

const repeated = <T extends z.ZodType>(item: T) => z.union([item, z.array(item)]).transform(v => Array.isArray(v) ? v : [v]).optional()

const status = z.enum(['new', 'handled', 'ignored'])

const listSchema = z.object({
  status: repeated(status),
  app: repeated(z.string()),
  kind: repeated(z.enum(['bug', 'feature', 'crash'])),
  limit: z.coerce.number().int().min(1).max(500).default(200),
})

const idParam = z.coerce.number().int().positive()
const REPORTS_PER_ITEM = 20

export const inboxApi = new Hono()
  .get('/', validQuery(listSchema), async (c) => {
    const q = c.req.valid('query')
    const [items, summary] = await Promise.all([
      listItems({ statuses: q.status, apps: q.app, kinds: q.kind, limit: q.limit }),
      inboxSummary(),
    ])
    return c.json({ items, ...summary }, 200)
  })
  .get('/kaneo/projects', async (c) => {
    const connection = await getKaneoConnection()
    if (!connection)
      return c.json({ error: 'Connect Kaneo in Settings first.' }, 400)
    try {
      const [projects, defaults] = await Promise.all([listKaneoProjects(connection), getDefaultProjects()])
      return c.json({ projects, defaults }, 200)
    }
    catch (err) {
      if (err instanceof KaneoError)
        return c.json({ error: err.message }, 502)
      throw err
    }
  })
  .get('/:id', async (c) => {
    const id = idParam.safeParse(c.req.param('id'))
    const found = id.success && await getItem(id.data, REPORTS_PER_ITEM)
    if (!found)
      return c.json({ error: 'Not found' }, 404)
    return c.json(found, 200)
  })
  .patch('/:id', validJson(z.object({ status })), async (c) => {
    const id = idParam.safeParse(c.req.param('id'))
    const item = id.success && await updateItem(id.data, { status: c.req.valid('json').status })
    if (!item)
      return c.json({ error: 'Not found' }, 404)
    return c.json(item, 200)
  })
  .post('/:id/kaneo', validJson(z.object({ projectId: z.string().min(1) })), async (c) => {
    const connection = await getKaneoConnection()
    if (!connection)
      return c.json({ error: 'Connect Kaneo in Settings first.' }, 400)
    const id = idParam.safeParse(c.req.param('id'))
    const found = id.success && await getItem(id.data, 1)
    if (!found || !found.reports[0])
      return c.json({ error: 'Not found' }, 404)
    if (found.item.kaneoTask)
      return c.json({ error: 'This item already has a Kaneo task.' }, 409)
    try {
      const task = await createKaneoTask(connection, c.req.valid('json').projectId, found.item, found.reports[0])
      // Sent to Kaneo means triaged: the work is tracked there now.
      const item = await updateItem(found.item.id, { kaneoTask: task, status: 'handled' })
      return c.json(item!, 200)
    }
    catch (err) {
      if (err instanceof KaneoError)
        return c.json({ error: err.message }, 502)
      throw err
    }
  })
