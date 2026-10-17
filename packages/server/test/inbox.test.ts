import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../src/app.ts'
import { auth } from '../src/auth/index.ts'
import { API_KEY_HEADER } from '../src/auth/middleware.ts'
import { db } from '../src/db/index.ts'
import { recordCrash } from '../src/inbox/store.ts'
import { sessionCookie } from './auth-helpers.ts'

let cookie: string

const crash = { message: 'called `Option::unwrap()` on a `None` value', location: 'src/git.rs:42:7', appVersion: '1.3.0', os: 'macos', arch: 'aarch64', workspaceContext: { dockTab: 'changes' } }

async function send(path: string, body: unknown, key = 'test-key-reviu'): Promise<Response> {
  return app.request(`/ingest/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'authorization': `Bearer ${key}` }, body: JSON.stringify(body) })
}

async function api(path: string, init: RequestInit = {}) {
  const res = await app.request(`/api/inbox${path}`, { ...init, headers: { 'content-type': 'application/json', cookie, ...init.headers } })
  return { status: res.status, body: await res.json() as any }
}

beforeAll(async () => {
  cookie = await sessionCookie()
})

beforeEach(async () => {
  await db.execute(sql`TRUNCATE inbox_item, setting CASCADE`)
  vi.unstubAllGlobals()
})

afterAll(async () => {
  await db.$client.end()
})

describe('inbox ingest', () => {
  it('takes feedback with the app key and names the app after it', async () => {
    expect((await send('feedback', { type: 'bug', title: 'x', description: '' }, 'wrong')).status).toBe(401)
    expect((await send('feedback', { type: 'bug' })).status).toBe(400)

    const res = await send('feedback', { type: 'bug', title: 'Diff view is empty', description: 'After switching branch', userEmail: 'a@b.dev' }, 'test-key-kinora')
    expect(res.status).toBe(201)

    const { body } = await api('?status=new')
    expect(body.items).toMatchObject([{ app: 'kinora', kind: 'bug', title: 'Diff view is empty', status: 'new', count: 1 }])
    expect(body.counts).toEqual({ new: 1, handled: 0, ignored: 0 })
  })

  it('groups crashes by message and location, keeping every report as sent', async () => {
    await send('crashes', { ...crash, backtrace: '   0: std::panicking\n   1: reviu::diff' })
    await send('crashes', { ...crash, appVersion: '1.2.9' })
    await send('crashes', { ...crash, location: 'src/other.rs:1:1' })

    const { body } = await api('')
    expect(body.items).toHaveLength(2)
    const group = body.items.find((i: any) => i.count === 2)
    expect(group.appVersions).toEqual(['1.2.9', '1.3.0'])

    const detail = await api(`/${group.id}`)
    expect(detail.body.reports).toHaveLength(2)
    expect(detail.body.reports[1].payload.backtrace).toBe('   0: std::panicking\n   1: reviu::diff')
    expect(detail.body.reports[0].payload).toMatchObject({ appVersion: '1.2.9', workspaceContext: { dockTab: 'changes' } })
  })

  it('reopens a handled crash when it happens again, and leaves ignored ones alone', async () => {
    const first = await recordCrash('reviu', crash)
    expect(first.outcome).toBe('new')
    await api(`/${first.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'handled' }) })
    const again = await recordCrash('reviu', crash)
    expect(again).toMatchObject({ outcome: 'reopened', item: { status: 'new', count: 2 } })

    await api(`/${first.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'ignored' }) })
    expect(await recordCrash('reviu', crash)).toMatchObject({ outcome: 'repeat', item: { status: 'ignored', count: 3 } })
  })

  it('keeps only the latest reports of a frequent crash', async () => {
    let id = 0
    for (let i = 0; i < 52; i++)
      id = (await recordCrash('reviu', { ...crash, happenedAt: String(i) })).item.id
    const { body } = await api(`/${id}`)
    expect(body.item.count).toBe(52)
    const [{ count }] = (await db.execute<{ count: number }>(sql`SELECT count(*)::int AS count FROM inbox_report WHERE item_id = ${id}`)).rows
    expect(count).toBe(50)
    expect(body.reports[0].payload.happenedAt).toBe('51')
  })
})

describe('inbox API', () => {
  it('lets API keys read and triage, not send to Kaneo', async () => {
    const { item } = await recordCrash('reviu', crash)
    const { key } = await auth.api.createApiKey({ body: { name: 'agent' }, headers: new Headers({ cookie }) })
    const withKey = (init: RequestInit = {}) => ({ ...init, headers: { 'content-type': 'application/json', [API_KEY_HEADER]: key } })

    expect((await app.request(`/api/inbox/${item.id}`, withKey())).status).toBe(200)
    expect((await app.request(`/api/inbox/${item.id}`, withKey({ method: 'PATCH', body: JSON.stringify({ status: 'handled' }) }))).status).toBe(200)
    expect((await app.request(`/api/inbox/${item.id}/kaneo`, withKey({ method: 'POST', body: JSON.stringify({ projectId: 'p' }) }))).status).toBe(403)
  })

  it('creates the Kaneo task once, links it and marks the item handled', async () => {
    const calls: { url: string, body?: any }[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      if (url.includes('/api/project'))
        return Response.json([{ id: 'p1', name: 'Reviu', slug: 'REV', extra: true }])
      return Response.json({ id: 't1' })
    })
    const settings = await app.request('/api/settings/kaneo', { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ url: 'https://kaneo.test/', apiKey: 'k', workspaceId: 'w1' }) })
    expect(await settings.json()).toEqual({ configured: true, url: 'https://kaneo.test', workspaceId: 'w1', apiKeyHint: '…k' })

    const { item } = await recordCrash('reviu', { ...crash, backtrace: 'frame 0\nframe 1' })
    const created = await api(`/${item.id}/kaneo`, { method: 'POST', body: JSON.stringify({ projectId: 'p1' }) })
    expect(created.body).toMatchObject({ status: 'handled', kaneoTask: { id: 't1', url: 'https://kaneo.test/dashboard/workspace/w1/project/p1/task/t1' } })

    const task = calls.find(c => c.url === 'https://kaneo.test/api/task/p1')!
    expect(task.body.title).toBe(crash.message)
    expect(task.body.description).toContain('frame 1')
    expect(task.body.description).toContain(`/inbox/${item.id}`)
    expect(calls.filter(c => c.url.endsWith('/api/label')).map(c => c.body.name)).toEqual(['crash'])

    expect((await api(`/${item.id}/kaneo`, { method: 'POST', body: JSON.stringify({ projectId: 'p1' }) })).status).toBe(409)
    expect((await api('/kaneo/projects')).body).toEqual({ projects: [{ id: 'p1', name: 'Reviu', slug: 'REV' }], defaults: { reviu: 'p1' } })
  })
})
