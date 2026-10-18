import { createMiddleware } from 'hono/factory'
import { logger } from '../lib/logger.ts'

const THROTTLE_MS = 60_000
const MAX_REASON_CHARS = 300

const lastLogged = new Map<string, { at: number, skipped: number }>()

async function reasonOf(res: Response): Promise<string | undefined> {
  const body: unknown = await res.clone().json().catch(() => undefined)
  if (!body || typeof body !== 'object')
    return undefined
  const reason = 'detail' in body ? body.detail : 'error' in body ? body.error : undefined
  return typeof reason === 'string' ? reason.slice(0, MAX_REASON_CHARS) : undefined
}

/**
 * Logs the requests a public ingest refuses, with the reason its response gives, so a site or app
 * that stopped reporting shows up in the logs. One line per minute per status, path and reason:
 * a client stuck on a bad key or over its rate limit would otherwise log every request.
 */
export const logRejections = createMiddleware(async (c, next) => {
  await next()
  const status = c.res.status
  if (status < 400 || c.req.method === 'OPTIONS')
    return
  const reason = await reasonOf(c.res)
  // The path only: the query string can hold a DSN's public key.
  const key = `${status} ${c.req.path} ${reason}`
  const now = Date.now()
  const last = lastLogged.get(key)
  if (last && now - last.at < THROTTLE_MS) {
    last.skipped++
    return
  }
  // Bounded by the distinct rejections of the last minute.
  if (lastLogged.size > 1000)
    lastLogged.clear()
  lastLogged.set(key, { at: now, skipped: 0 })
  const origin = c.req.header('origin') ?? c.req.header('referer')
  logger.warn({ status, path: c.req.path, reason, ...(origin && { origin }), ...(last?.skipped && { sameSinceLastLine: last.skipped }) }, 'ingest request rejected')
})

export function forgetRejections(): void {
  lastLogged.clear()
}
