import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { app } from '../src/app.ts'
import { auth } from '../src/auth/index.ts'
import { API_KEY_HEADER } from '../src/auth/middleware.ts'
import { prepareSetup, SETUP_CODE_HEADER } from '../src/auth/setup.ts'
import { db } from '../src/db/index.ts'
import { sessionCookie, TEST_ACCOUNT } from './auth-helpers.ts'

const ORIGIN = 'http://localhost:5175'

async function signUp(body: object, setupCode?: string): Promise<Response> {
  return app.request('/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'origin': ORIGIN, ...(setupCode && { [SETUP_CODE_HEADER]: setupCode }) },
    body: JSON.stringify(body),
  })
}

beforeEach(async () => {
  await db.execute(sql`TRUNCATE "user" CASCADE`)
})

afterAll(async () => {
  await db.$client.end()
})

describe('single-user auth', () => {
  it('reports whether the instance still needs its account', async () => {
    expect(await (await app.request('/api/setup')).json()).toEqual({ needsSetup: true })
    await sessionCookie()
    expect(await (await app.request('/api/setup')).json()).toEqual({ needsSetup: false })
  })

  it('requires the setup code to sign up', async () => {
    await prepareSetup()
    expect((await signUp(TEST_ACCOUNT)).status).toBe(403)
    expect((await signUp(TEST_ACCOUNT, 'wrong-code')).status).toBe(403)

    const res = await signUp(TEST_ACCOUNT, await prepareSetup())
    expect(res.status).toBe(200)
  })

  it('refuses a second account, even with the old setup code', async () => {
    const code = await prepareSetup()
    expect((await signUp(TEST_ACCOUNT, code)).status).toBe(200)

    expect((await signUp({ ...TEST_ACCOUNT, email: 'someone@else.dev' }, code)).status).toBe(403)
    expect(await prepareSetup()).toBeUndefined()
  })

  it('protects the logs API but not health and ingest', async () => {
    expect((await app.request('/api/logs/facets?from=2026-10-16T00:00:00Z&to=2026-10-16T01:00:00Z')).status).toBe(401)
    expect((await app.request('/api/logs/tail')).status).toBe(401)
    expect((await app.request('/health')).status).toBe(200)

    const cookie = await sessionCookie()
    const res = await app.request('/api/logs/facets?from=2026-10-16T00:00:00Z&to=2026-10-16T01:00:00Z', { headers: { cookie } })
    expect(res.status).toBe(200)
  })

  it('lets API keys read logs, nothing else, until revoked', async () => {
    const headers = new Headers({ cookie: await sessionCookie() })
    const created = await auth.api.createApiKey({ body: { name: 'agent' }, headers })
    expect(created.key).toMatch(/^sonar_/)
    const withKey = { headers: { [API_KEY_HEADER]: created.key } }
    const facets = '/api/logs/facets?from=2026-10-16T00:00:00Z&to=2026-10-16T01:00:00Z'

    expect((await app.request(facets, withKey)).status).toBe(200)
    expect((await app.request('/api/logs', { ...withKey, method: 'POST' })).status).toBe(403)
    expect((await app.request('/api/alerts/rules', withKey)).status).toBe(401)
    expect((await app.request(facets, { headers: { [API_KEY_HEADER]: 'sonar_wrong' } })).status).toBe(401)

    await auth.api.deleteApiKey({ body: { keyId: created.id }, headers })
    expect((await app.request(facets, withKey)).status).toBe(401)
  })
})
