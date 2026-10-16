import { Hono } from 'hono'
import { logIngest } from './ingest/logs.ts'

export const app = new Hono()

app.get('/health', c => c.json({ status: 'ok' }))
app.route('/ingest', logIngest)
