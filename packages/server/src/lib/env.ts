import { existsSync } from 'node:fs'
import process from 'node:process'
import { z } from 'zod'

if (existsSync('.env'))
  process.loadEnvFile()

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
  // Built web app to serve (the Docker image sets it). Unset in dev, where Vite serves the UI.
  WEB_DIST_DIR: z.string().optional(),
  // Full days of logs kept besides today. At least 1: ingest accepts timestamps from yesterday.
  LOG_RETENTION_DAYS: z.coerce.number().int().min(1),
  // `name:token` pairs, comma-separated (e.g. `ops:abc,apps:def`). The name becomes the log `host`.
  LOG_INGEST_TOKENS: z.string().transform((value, ctx) => {
    const tokens = new Map<string, string>()
    for (const pair of value.split(',').map(p => p.trim()).filter(Boolean)) {
      const [name, token] = pair.split(':')
      if (!name || !token || pair.split(':').length !== 2) {
        ctx.addIssue({ code: 'custom', message: `Invalid LOG_INGEST_TOKENS entry "${pair}", expected name:token` })
        return z.NEVER
      }
      tokens.set(token, name)
    }
    return tokens
  }),
})

export type Env = z.infer<typeof envSchema>

export const env = envSchema.parse(process.env)
