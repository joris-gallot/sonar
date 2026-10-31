import type { ClientResponse, InferResponseType } from 'hono/client'
import type { AppType } from '../app.ts'
import { hc } from 'hono/client'
import { API_KEY_HEADER } from '../auth/middleware.ts'

export function createClient(baseUrl: string, token: string, fetch?: typeof globalThis.fetch) {
  return hc<AppType>(baseUrl, { headers: { [API_KEY_HEADER]: token }, fetch }).api
}

export type SonarClient = ReturnType<typeof createClient>
export type LogEntry = InferResponseType<SonarClient['logs']['$get'], 200>['entries'][number]

type OkBody<R> = R extends ClientResponse<infer T, 200, 'json'> ? T : never

/** Resolves to the 200 body, or throws with the server's error message. */
export async function unwrap<R extends ClientResponse<unknown, number, 'json'>>(request: Promise<R>): Promise<OkBody<R>> {
  const res = await request
  const body: unknown = await res.json().catch(() => undefined)
  if (!res.ok) {
    const message = body && typeof body === 'object' && 'error' in body ? String(body.error) : `HTTP ${res.status}`
    throw new Error(message)
  }
  return body as OkBody<R>
}
