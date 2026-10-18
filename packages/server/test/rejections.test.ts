import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../src/app.ts'
import { db } from '../src/db/index.ts'
import { forgetRejections } from '../src/ingest/rejections.ts'
import { logger } from '../src/lib/logger.ts'

const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
const UNKNOWN_SITE = '00000000-0000-4000-8000-000000000000'

const warn = vi.spyOn(logger, 'warn')

function track(website: string) {
  return app.request('/ingest/events', {
    method: 'POST',
    headers: { 'content-type': 'text/plain', 'user-agent': CHROME_MAC, 'origin': 'https://kinora.dev' },
    body: JSON.stringify({ type: 'event', payload: { website, hostname: 'kinora.dev', url: 'https://kinora.dev/' } }),
  })
}

function rejections() {
  return warn.mock.calls.filter(call => call[1] === 'ingest request rejected').map(call => call[0])
}

beforeEach(() => {
  warn.mockClear()
  forgetRejections()
})

afterAll(async () => {
  await db.$client.end()
})

describe('rejected ingest requests', () => {
  it('logs the reason once a minute per rejection', async () => {
    expect((await track(UNKNOWN_SITE)).status).toBe(404)
    await track(UNKNOWN_SITE)
    await track(UNKNOWN_SITE)

    expect(rejections()).toEqual([{ status: 404, path: '/ingest/events', reason: `unknown site ${UNKNOWN_SITE}`, origin: 'https://kinora.dev' }])
  })

  it('keeps the query string, which can hold a DSN key, out of the log', async () => {
    const res = await app.request('/api/999999/envelope/?sentry_key=abc123&sentry_version=7', { method: 'POST', body: '{}\n' })
    expect(res.status).toBe(401)

    expect(rejections()).toEqual([{ status: 401, path: '/api/999999/envelope/', reason: 'invalid DSN' }])
    expect(JSON.stringify(rejections())).not.toContain('abc123')
  })

  it('leaves out log ingest and preflights', async () => {
    expect((await app.request('/ingest/logs', { method: 'POST', body: '[]' })).status).toBe(401)
    await app.request('/ingest/events', { method: 'OPTIONS' })

    expect(rejections()).toEqual([])
  })
})
