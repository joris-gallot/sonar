import type { Context, MiddlewareHandler } from 'hono'
import { createMiddleware } from 'hono/factory'
import { auth } from './index.ts'

export const API_KEY_HEADER = 'x-api-key'

/** Rejects requests without a valid session cookie. */
export const requireSession = createMiddleware(async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers })
  if (!session)
    return c.json({ error: 'Sign in to continue.' }, 401)
  return next()
})

/**
 * A session, or an API key: agent tokens read, and only write where `canWrite` allows
 * (e.g. triaging the inbox), never rules or settings.
 */
export function requireSessionOrKey(canWrite: (c: Context) => boolean = () => false): MiddlewareHandler {
  return async (c, next) => {
    const key = c.req.header(API_KEY_HEADER)
    if (key === undefined)
      return requireSession(c, next)
    if (c.req.method !== 'GET' && !canWrite(c))
      return c.json({ error: 'API keys can\'t do this.' }, 403)
    const { valid } = await auth.api.verifyApiKey({ body: { key } })
    if (!valid)
      return c.json({ error: 'Invalid or revoked API key.' }, 401)
    return next()
  }
}
