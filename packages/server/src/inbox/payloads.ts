import { createHash } from 'node:crypto'
import { z } from 'zod'

const optionalText = (max: number) => z.string().trim().max(max).optional()

// Fields the inbox reads; anything else an app sends is kept in the report as is.
export const feedbackSchema = z.looseObject({
  type: z.enum(['bug', 'feature']),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000),
  userEmail: optionalText(320),
  appVersion: optionalText(64),
})

export const crashSchema = z.looseObject({
  message: z.string().trim().min(1).max(2000),
  // Where it happened in the code (panic location, top in-app frame).
  location: optionalText(1000),
  // Not trimmed: the first frame's indentation lines it up with the others.
  backtrace: z.string().max(40_000).optional(),
  appVersion: optionalText(64),
  os: optionalText(64),
  osVersion: optionalText(200),
  arch: optionalText(64),
  happenedAt: optionalText(100),
  userEmail: optionalText(320),
  recentLogs: z.string().max(70_000).optional(),
  // Overrides the default grouping by message and location.
  fingerprint: optionalText(128),
})

export type FeedbackInput = z.infer<typeof feedbackSchema>
export type CrashInput = z.infer<typeof crashSchema>

/** Same message at the same place in the code: the same crash, whoever hit it. */
export function crashFingerprint(crash: Pick<CrashInput, 'message' | 'location' | 'fingerprint'>): string {
  if (crash.fingerprint)
    return crash.fingerprint
  return createHash('sha256').update(`${crash.message}\n${crash.location ?? ''}`).digest('hex').slice(0, 16)
}

export function singleLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}
