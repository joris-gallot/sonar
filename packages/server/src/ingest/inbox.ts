import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { createMiddleware } from 'hono/factory'
import { validJson } from '../api/validate.ts'
import { crashMessage, feedbackMessage, notify } from '../inbox/notify.ts'
import { crashSchema, feedbackSchema } from '../inbox/payloads.ts'
import { recordCrash, recordFeedback } from '../inbox/store.ts'
import { env } from '../lib/env.ts'
import { logger } from '../lib/logger.ts'
import { createBearerAuth } from './tokens.ts'

// A crash report carries up to 40 KB of backtrace and 70 KB of logs.
const MAX_BODY_BYTES = 256 * 1024

const authenticate = createBearerAuth(env.INBOX_APP_KEYS)

// The key's name is the app.
const requireAppKey = createMiddleware<{ Variables: { app: string } }>(async (c, next) => {
  const app = authenticate(c.req.header('authorization'))
  if (!app)
    return c.json({ error: 'unauthorized' }, 401)
  c.set('app', app)
  return next()
})

// Not awaited: the app gets its answer without waiting on Telegram.
function sendLater(html: string): void {
  notify(html).catch(err => logger.warn({ err }, 'inbox notification failed'))
}

const limitBody = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: c => c.json({ error: 'payload too large' }, 413) })

// Middlewares per route, not `use`: this router shares the /ingest prefix with the log ingest.
export const inboxIngest = new Hono<{ Variables: { app: string } }>()
  .post('/feedback', limitBody, requireAppKey, validJson(feedbackSchema), async (c) => {
    const input = c.req.valid('json')
    const item = await recordFeedback(c.get('app'), input)
    sendLater(feedbackMessage(item, input))
    return c.json({ id: item.id }, 201)
  })
  .post('/crashes', limitBody, requireAppKey, validJson(crashSchema), async (c) => {
    const input = c.req.valid('json')
    const { item, outcome } = await recordCrash(c.get('app'), input)
    // Repeats of a known crash, and crashes marked ignored, stay quiet.
    if (outcome !== 'repeat' && item.status === 'new')
      sendLater(crashMessage(item, outcome, input))
    return c.json({ id: item.id, count: item.count }, 201)
  })
