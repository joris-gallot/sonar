import { Hono } from 'hono'
import { z } from 'zod'
import { createProject, deleteProject, getEvent, getIssue, issueCounts, listEvents, listIssues, listProjects, setIssueStatus } from '../errors/store.ts'
import { env } from '../lib/env.ts'
import { validJson, validQuery } from './validate.ts'

const idParam = z.coerce.number().int().positive()
const issueStatus = z.enum(['unresolved', 'resolved', 'ignored'])
const repeated = <T extends z.ZodType>(item: T) => z.union([item, z.array(item)]).transform(v => Array.isArray(v) ? v : [v]).optional()
const EVENTS_PER_ISSUE = 20

/** `https://<public key>@<host>/<project id>`, what the apps put in their Sentry SDK config. */
export function dsnOf(project: { id: number, publicKey: string }): string {
  const base = new URL(env.BASE_URL)
  return `${base.protocol}//${project.publicKey}@${base.host}${base.pathname.replace(/\/$/, '')}/${project.id}`
}

export const errorsApi = new Hono()
  .get('/projects', async (c) => {
    const projects = await listProjects()
    return c.json(projects.map(({ publicKey, ...project }) => ({ ...project, dsn: dsnOf({ id: project.id, publicKey }) })), 200)
  })
  .post('/projects', validJson(z.object({ name: z.string().trim().min(1).max(100) })), async (c) => {
    const { name } = c.req.valid('json')
    try {
      const project = await createProject(name)
      return c.json({ id: project.id, name: project.name, dsn: dsnOf(project) }, 201)
    }
    catch (err) {
      if ((err as { cause?: { code?: string } }).cause?.code === '23505')
        return c.json({ error: `A project named “${name}” already exists.` }, 409)
      throw err
    }
  })
  .delete('/projects/:id', async (c) => {
    const id = idParam.safeParse(c.req.param('id'))
    if (!id.success || !await deleteProject(id.data))
      return c.json({ error: 'Not found' }, 404)
    return c.json({ ok: true }, 200)
  })
  .get('/events', validQuery(z.object({
    project: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })), async (c) => {
    const { project, limit } = c.req.valid('query')
    return c.json(await listEvents(project, limit), 200)
  })
  .get('/events/:id', async (c) => {
    const id = idParam.safeParse(c.req.param('id'))
    const event = id.success && await getEvent(id.data)
    if (!event)
      return c.json({ error: 'Not found' }, 404)
    return c.json(event, 200)
  })
  .get('/issues', validQuery(z.object({
    status: repeated(issueStatus),
    project: repeated(z.coerce.number().int().positive()),
    q: z.string().trim().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  })), async (c) => {
    const q = c.req.valid('query')
    const [issues, counts, projects] = await Promise.all([
      listIssues({ statuses: q.status, projectIds: q.project, search: q.q || undefined, limit: q.limit }),
      issueCounts(),
      listProjects(),
    ])
    return c.json({ issues, counts, projects: projects.map(p => ({ id: p.id, name: p.name })) }, 200)
  })
  .get('/issues/:id', async (c) => {
    const id = idParam.safeParse(c.req.param('id'))
    const found = id.success && await getIssue(id.data, EVENTS_PER_ISSUE)
    if (!found)
      return c.json({ error: 'Not found' }, 404)
    // The latest event in full: what the issue page shows first.
    const latest = found.events[0] && await getEvent(found.events[0].id)
    return c.json({ ...found, latest: latest ?? null }, 200)
  })
  .patch('/issues/:id', validJson(z.object({ status: issueStatus })), async (c) => {
    const id = idParam.safeParse(c.req.param('id'))
    const issue = id.success && await setIssueStatus(id.data, c.req.valid('json').status)
    if (!issue)
      return c.json({ error: 'Not found' }, 404)
    return c.json(issue, 200)
  })
