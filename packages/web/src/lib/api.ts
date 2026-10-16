import type { AppType } from '@sonar/server'
import type { ClientResponse, InferResponseType } from 'hono/client'
import { hc } from 'hono/client'

// Absolute base: $url() (used for EventSource) can't build URLs from a relative one.
export const api = hc<AppType>(window.location.origin).api

export type LogEntry = InferResponseType<typeof api.logs.$get, 200>['entries'][number]
export type Histogram = InferResponseType<typeof api.logs.histogram.$get, 200>

type OkBody<R> = R extends ClientResponse<infer T, 200, 'json'> ? T : never

/** Resolves to the 200 body, or throws with the server's error message. */
export async function unwrap<R extends ClientResponse<unknown, number, 'json'>>(request: Promise<R>): Promise<OkBody<R>> {
  const res = await request
  // Session expired or signed out elsewhere: start over from the sign-in page.
  if (res.status === 401) {
    window.location.assign('/sign-in')
    throw new Error('Signed out')
  }
  const body: unknown = await res.json().catch(() => undefined)
  if (!res.ok) {
    const message = body && typeof body === 'object' && 'error' in body ? String(body.error) : `HTTP ${res.status}`
    throw new Error(message)
  }
  return body as OkBody<R>
}
