import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { Hono } from 'hono'
import { auth } from '../auth/index.ts'
import { API_KEY_HEADER } from '../auth/middleware.ts'
import { env } from '../lib/env.ts'
import { createClient } from './client.ts'
import { registerTools } from './tools.ts'

function isTimeZone(timeZone: string): boolean {
  try {
    // eslint-disable-next-line no-new -- throws a RangeError on an unknown zone
    new Intl.DateTimeFormat('en', { timeZone })
    return true
  }
  catch {
    return false
  }
}

/**
 * MCP server for coding agents over Streamable HTTP, stateless (one server per request).
 * Its tools call the API through `fetchApp` with the agent's key, so the key's rights are the API's.
 */
export function mcpRoute(fetchApp: (request: Request) => Response | Promise<Response>) {
  return new Hono()
    .post('/', async (c) => {
      const key = c.req.header(API_KEY_HEADER)
      if (!key || !(await auth.api.verifyApiKey({ body: { key } })).valid)
        return c.json({ error: `A valid sonar API key is required in the ${API_KEY_HEADER} header.` }, 401)
      // The agent's time zone for day buckets, from the URL it was configured with (?tz=Europe/Paris).
      const timeZone = c.req.query('tz') ?? 'UTC'
      if (!isTimeZone(timeZone))
        return c.json({ error: `Unknown time zone ${timeZone}.` }, 400)

      const server = new McpServer({ name: 'sonar', version: '0.0.0' })
      const api = createClient(env.BASE_URL, key, async (input, init) => fetchApp(new Request(input, init)))
      registerTools(server, api, env.BASE_URL, timeZone)
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      await server.connect(transport)
      return transport.handleRequest(c.req.raw)
    })
    // Stateless: no server-initiated stream to open, no session to end.
    .on(['GET', 'DELETE'], '/', c => c.json({ error: 'This MCP server only takes POST requests.' }, 405, { Allow: 'POST' }))
}
