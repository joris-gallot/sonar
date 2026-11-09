import { existsSync } from 'node:fs'
import process from 'node:process'
import { z } from 'zod'

if (existsSync('.env'))
  process.loadEnvFile()

/** `name:token` pairs, comma-separated, as a token → name map. */
function namedTokens(variable: string) {
  return z.string().transform((value, ctx) => {
    const tokens = new Map<string, string>()
    for (const pair of value.split(',').map(p => p.trim()).filter(Boolean)) {
      const [name, token] = pair.split(':')
      if (!name || !token || pair.split(':').length !== 2) {
        ctx.addIssue({ code: 'custom', message: `Invalid ${variable} entry "${pair}", expected name:token` })
        return z.NEVER
      }
      tokens.set(token, name)
    }
    return tokens
  })
}

const serviceAccount = z.string().trim().transform((value, ctx) => {
  if (!value)
    return undefined
  // Env file loaders (Node's included) turn the key's \n escapes into real newlines, which JSON rejects inside strings.
  for (const text of [value, value.replace(/\r?\n/g, '\\n')]) {
    try {
      const parsed = z.object({ client_email: z.string(), private_key: z.string() }).safeParse(JSON.parse(text))
      if (parsed.success)
        return parsed.data
    }
    catch {}
  }
  ctx.addIssue({ code: 'custom', message: 'GOOGLE_SERVICE_ACCOUNT_JSON must be the service account key JSON (with client_email and private_key)' })
  return z.NEVER
})

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']),
  PORT: z.coerce.number().int(),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']),
  POSTGRES_USER: z.string(),
  POSTGRES_PASSWORD: z.string(),
  POSTGRES_HOST: z.string(),
  POSTGRES_PORT: z.coerce.number().int(),
  POSTGRES_DB: z.string(),
  // URL the UI is reached at (dev: the Vite server), used by Better Auth for cookies and origin checks.
  BASE_URL: z.url(),
  AUTH_SECRET: z.string().min(32),
  // Header holding the client's IP for the sign-in rate limit, e.g. `cf-connecting-ip` behind Cloudflare,
  // whose edge IP would otherwise land in X-Forwarded-For. Unset: X-Forwarded-For.
  CLIENT_IP_HEADER: z.string().trim().toLowerCase().optional(),
  // Built web app to serve (the Docker image sets it). Unset in dev, where Vite serves the UI.
  WEB_DIST_DIR: z.string().optional(),
  // Full days of logs kept besides today. At least 1: ingest accepts timestamps from yesterday.
  LOG_RETENTION_DAYS: z.coerce.number().int().min(1),
  // Days of Sentry error events kept (they are few and worth more history than logs).
  ERROR_RETENTION_DAYS: z.coerce.number().int().min(1),
  // Days of website pageviews and events kept.
  TRAFFIC_RETENTION_DAYS: z.coerce.number().int().min(1),
  // Days of uptime check results kept. At least 30: the uptime bars cover 30 days.
  UPTIME_RETENTION_DAYS: z.coerce.number().int().min(30),
  // Days of server and container metrics kept (5-minute averages past the first two days).
  METRICS_RETENTION_DAYS: z.coerce.number().int().min(3),
  // `name:token` pairs, comma-separated (e.g. `ops:abc,apps:def`). The name becomes the log `host`.
  LOG_INGEST_TOKENS: namedTokens('LOG_INGEST_TOKENS'),
  // Same format, one per app sending feedback and crash reports (e.g. `reviu:abc,kinora:def`). Unset: no app can.
  INBOX_APP_KEYS: namedTokens('INBOX_APP_KEYS').optional().transform(v => v ?? new Map<string, string>()),
  // Google service account JSON key, inline (not a path) so it fits in the deploy's env. Unset: no Search Console.
  GOOGLE_SERVICE_ACCOUNT_JSON: serviceAccount.optional(),
})

export type Env = z.infer<typeof envSchema>

export const env = envSchema.parse(process.env)
