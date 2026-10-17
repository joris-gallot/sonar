import { apiKey } from '@better-auth/api-key'
import { APIError, betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { createAuthMiddleware } from 'better-auth/api'
import { db } from '../db/index.ts'
import { env } from '../lib/env.ts'
import { hasAccount, isValidSetupCode, prepareSetup, SETUP_CODE_HEADER } from './setup.ts'

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: 'pg' }),
  baseURL: env.BASE_URL,
  secret: env.AUTH_SECRET,
  basePath: '/api/auth',
  emailAndPassword: { enabled: true },
  ...(env.CLIENT_IP_HEADER && { advanced: { ipAddress: { ipAddressHeaders: [env.CLIENT_IP_HEADER] } } }),
  plugins: [
    // Agent tokens (MCP). The plugin's default limit of 10 requests a day would stop an agent mid-debug.
    apiKey({ defaultPrefix: 'sonar_', startingCharactersConfig: { charactersLength: 10 }, rateLimit: { enabled: false } }),
  ],
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // A header, not a body field: the sign-up body is validated against the user fields.
      if (ctx.path === '/sign-up/email' && !isValidSetupCode(ctx.headers?.get(SETUP_CODE_HEADER)))
        throw new APIError('FORBIDDEN', { message: 'The setup code is missing or wrong. Find it in the server logs.' })
    }),
  },
  databaseHooks: {
    user: {
      create: {
        // Single-user instance: enforced here too, whatever the endpoint creating the user.
        before: async () => {
          if (await hasAccount())
            throw new APIError('FORBIDDEN', { message: 'Sonar already has its account. Sign in instead.' })
        },
        after: async () => {
          await prepareSetup()
        },
      },
    },
  },
})
