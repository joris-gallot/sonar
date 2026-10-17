import type { ErrorIssue } from '../db/schemas/index.ts'
import type { NewErrorEvent } from './normalize.ts'
import type { IssueOutcome } from './store.ts'
import { getTelegramChannel } from '../alerts/settings.ts'
import { escapeHtml, sendTelegramMessage } from '../alerts/telegram.ts'
import { env } from '../lib/env.ts'
import { logger } from '../lib/logger.ts'

export function issueUrl(id: number): string {
  return `${env.BASE_URL.replace(/\/$/, '')}/errors/${id}`
}

export function issueMessage(projectName: string, issue: ErrorIssue, outcome: Exclude<IssueOutcome, 'repeat'>, event: NewErrorEvent): string {
  const headline = outcome === 'new' ? 'new error' : `error is back after being resolved (${issue.count} events in all)`
  return [
    `🔥 <b>${escapeHtml(projectName)}</b> ${headline}`,
    `<code>${escapeHtml(issue.title)}</code>`,
    ...(issue.culprit ? [`in ${escapeHtml(issue.culprit)}`] : []),
    ...([event.release, event.environment].some(Boolean) ? [escapeHtml([event.release, event.environment].filter(Boolean).join(', '))] : []),
    `<a href="${issueUrl(issue.id)}">Open in sonar</a>`,
  ].join('\n')
}

/** Best effort and not awaited: the SDK gets its answer without waiting on Telegram. */
export function notifyIssue(html: string): void {
  void (async () => {
    const channel = await getTelegramChannel()
    if (!channel)
      return
    const result = await sendTelegramMessage(channel, html)
    if (!result.ok)
      logger.warn({ error: result.error }, 'error notification not delivered')
  })().catch(err => logger.warn({ err }, 'error notification failed'))
}
