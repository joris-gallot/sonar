import { createMiddleware } from 'hono/factory'
import { auth } from './index.ts'

/** Rejects requests without a valid session cookie. */
export const requireSession = createMiddleware(async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers })
  if (!session)
    return c.json({ error: 'Sign in to continue.' }, 401)
  return next()
})
