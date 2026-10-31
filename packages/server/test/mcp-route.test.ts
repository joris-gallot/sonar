import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { app } from '../src/app.ts'
import { auth } from '../src/auth/index.ts'
import { API_KEY_HEADER } from '../src/auth/middleware.ts'
import { db } from '../src/db/index.ts'
import { recordCrash } from '../src/inbox/store.ts'
import { sessionCookie } from './auth-helpers.ts'

let key: string

async function connect(headers: Record<string, string>, path = '/mcp') {
  const transport = new StreamableHTTPClientTransport(new URL(`http://sonar.test${path}`), {
    requestInit: { headers },
    fetch: async (input, init) => app.request(input instanceof Request ? input : String(input), init),
  })
  const client = new Client({ name: 'test', version: '0.0.0' })
  await client.connect(transport)
  return client
}

beforeAll(async () => {
  const cookie = await sessionCookie()
  key = (await auth.api.createApiKey({ body: { name: 'agent' }, headers: new Headers({ cookie }) })).key
  await db.execute(sql`TRUNCATE inbox_item CASCADE`)
})

afterAll(async () => {
  await db.$client.end()
})

describe('mcp endpoint', () => {
  it('refuses requests without a valid API key', async () => {
    await expect(connect({})).rejects.toThrow()
    await expect(connect({ [API_KEY_HEADER]: 'sonar_wrong' })).rejects.toThrow()
    expect((await app.request('/mcp', { method: 'POST', headers: { [API_KEY_HEADER]: key } })).status).not.toBe(401)
    expect((await app.request('/mcp?tz=Mars/Olympus', { method: 'POST', headers: { [API_KEY_HEADER]: key } })).status).toBe(400)
    expect((await app.request('/mcp')).status).toBe(405)
  })

  it('serves the tools, which read the API with the agent\'s key', async () => {
    await recordCrash('reviu', { message: 'boom', location: 'src/main.rs:1:1', appVersion: '1.0.0' })
    const client = await connect({ [API_KEY_HEADER]: key }, '/mcp?tz=Europe/Paris')

    const { tools } = await client.listTools()
    expect(tools.map(t => t.name)).toContain('search_logs')

    const result = await client.callTool({ name: 'list_inbox', arguments: {} }) as { content: { text: string }[], isError?: boolean }
    expect(result.isError).toBeFalsy()
    const { items } = JSON.parse(result.content[0]!.text)
    expect(items).toEqual([expect.objectContaining({ title: 'boom', url: expect.stringMatching(/^http:\/\/localhost:5175\/inbox\/\d+$/) })])
    await client.close()
  })
})
