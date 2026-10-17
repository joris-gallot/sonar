import type { InboxItem } from '../db/schemas/index.ts'
import type { CrashOutcome } from './store.ts'
import { getTelegramChannel } from '../alerts/settings.ts'
import { escapeHtml, sendTelegramMessage } from '../alerts/telegram.ts'
import { env } from '../lib/env.ts'
import { logger } from '../lib/logger.ts'
import { singleLine } from './payloads.ts'

const EXCERPT_MAX_CHARS = 300

export function inboxUrl(id: number): string {
  return `${env.BASE_URL.replace(/\/$/, '')}/inbox/${id}`
}

export function feedbackMessage(item: InboxItem, input: { type: string, description: string, userEmail?: string }): string {
  return [
    `${input.type === 'bug' ? '🐞' : '💡'} <b>${escapeHtml(item.app)}</b> ${input.type === 'bug' ? 'bug report' : 'feature request'}: ${escapeHtml(item.title)}`,
    ...(input.description ? [escapeHtml(singleLine(input.description, EXCERPT_MAX_CHARS))] : []),
    ...(input.userEmail ? [`From ${escapeHtml(input.userEmail)}`] : []),
    `<a href="${inboxUrl(item.id)}">Open in sonar</a>`,
  ].join('\n')
}

export function crashMessage(item: InboxItem, outcome: Exclude<CrashOutcome, 'repeat'>, input: { location?: string, appVersion?: string }): string {
  const headline = outcome === 'new' ? 'new crash' : `crash is back after being marked handled (${item.count} times in all)`
  return [
    `💥 <b>${escapeHtml(item.app)}</b> ${headline}`,
    `<code>${escapeHtml(item.title)}</code>`,
    ...(input.location ? [`at ${escapeHtml(input.location)}`] : []),
    ...(input.appVersion ? [`Version ${escapeHtml(input.appVersion)}`] : []),
    `<a href="${inboxUrl(item.id)}">Open in sonar</a>`,
  ].join('\n')
}

/** Best effort: a missing or failing Telegram channel never loses the report. */
export async function notify(html: string): Promise<void> {
  const channel = await getTelegramChannel()
  if (!channel)
    return
  const result = await sendTelegramMessage(channel, html)
  if (!result.ok)
    logger.warn({ error: result.error }, 'inbox notification not delivered')
}
