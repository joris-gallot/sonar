import { Buffer } from 'node:buffer'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { count } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { user } from '../db/schemas/index.ts'

// While nobody has signed up, sign-up requires this code. It only appears in the server logs,
// so whoever reaches the UI first can't claim the instance without access to the host.
let setupCode: string | undefined

export const SETUP_CODE_HEADER = 'x-setup-code'

export async function hasAccount(): Promise<boolean> {
  const [row] = await db.select({ value: count() }).from(user)
  return (row?.value ?? 0) > 0
}

/** Generates a setup code when no account exists yet and returns it, or undefined once set up. */
export async function prepareSetup(): Promise<string | undefined> {
  if (await hasAccount()) {
    setupCode = undefined
    return undefined
  }
  setupCode ??= randomBytes(6).toString('base64url')
  return setupCode
}

export function isValidSetupCode(value: unknown): boolean {
  if (!setupCode || typeof value !== 'string')
    return false
  const expected = Buffer.from(setupCode)
  const given = Buffer.from(value.trim())
  return expected.length === given.length && timingSafeEqual(expected, given)
}
