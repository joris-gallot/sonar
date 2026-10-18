import type { UptimeStatus } from '../db/schemas/index.ts'

export interface ProbeResult {
  status: UptimeStatus
  responseMs: number | null
  httpStatus: number | null
  error: string | null
  services: Record<string, string> | null
}

const HEALTH_STATUSES = new Set(['ok', 'degraded', 'error'])

/**
 * The `{ status, services: { <name>: { status } } }` body the apps' healthchecks answer with.
 * Anything else (a web page, another shape) is ignored: the HTTP status alone decides.
 */
function readHealth(body: unknown): { status?: string, services?: Record<string, string> } {
  if (!body || typeof body !== 'object')
    return {}
  const { status, services } = body as { status?: unknown, services?: unknown }
  const named = services && typeof services === 'object'
    ? Object.entries(services).flatMap(([name, value]) => {
        const s = value && typeof value === 'object' ? (value as { status?: unknown }).status : value
        return typeof s === 'string' ? [[name, s] as const] : []
      })
    : []
  return {
    ...(typeof status === 'string' && HEALTH_STATUSES.has(status) && { status }),
    ...(named.length && { services: Object.fromEntries(named) }),
  }
}

function failingServices(services: Record<string, string> | undefined): string | undefined {
  const failing = Object.entries(services ?? {}).filter(([, status]) => status !== 'ok')
  return failing.length ? failing.map(([name, status]) => `${name} ${status}`).join(', ') : undefined
}

function describeFailure(err: unknown, timeoutSeconds: number): string {
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'))
    return `no answer within ${timeoutSeconds} s`
  // fetch wraps the network error: ENOTFOUND, ECONNREFUSED, CERT_HAS_EXPIRED…
  const cause = err instanceof Error ? err.cause as { code?: string, message?: string } | undefined : undefined
  return cause?.code ?? cause?.message ?? (err instanceof Error ? err.message : String(err))
}

/** One GET of the URL, as a visitor would make it: up on a 2xx in time, down otherwise. */
export async function probe(url: string, timeoutSeconds: number, fetchImpl: typeof fetch = fetch): Promise<ProbeResult> {
  const started = performance.now()
  try {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(timeoutSeconds * 1000),
      redirect: 'follow',
      headers: { 'user-agent': 'sonar-uptime', 'accept': 'application/json, text/html;q=0.9, */*;q=0.8' },
    })
    const isJson = res.headers.get('content-type')?.includes('json')
    const body: unknown = isJson ? await res.json().catch(() => undefined) : await res.body?.cancel()
    const responseMs = Math.round(performance.now() - started)
    const health = readHealth(body)
    const failing = failingServices(health.services)
    const base = { responseMs, httpStatus: res.status, services: health.services ?? null }
    if (!res.ok)
      return { ...base, status: 'down', error: `HTTP ${res.status}${failing ? `: ${failing}` : ''}` }
    if (health.status === 'error')
      return { ...base, status: 'down', error: failing ?? 'reported error' }
    if (health.status === 'degraded')
      return { ...base, status: 'degraded', error: failing ?? 'reported degraded' }
    return { ...base, status: 'up', error: null }
  }
  catch (err) {
    return { status: 'down', responseMs: null, httpStatus: null, error: describeFailure(err, timeoutSeconds), services: null }
  }
}
