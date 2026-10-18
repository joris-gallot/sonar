import type { UptimeCheck } from '../db/schemas/index.ts'
import type { Transition } from './state.ts'
import { getTelegramChannel } from '../alerts/settings.ts'
import { escapeHtml, sendTelegramMessage } from '../alerts/telegram.ts'
import { env } from '../lib/env.ts'
import { logger } from '../lib/logger.ts'

export function checkUrl(id: number): string {
  return `${env.BASE_URL.replace(/\/$/, '')}/uptime/${id}`
}

export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1)
    return `${Math.max(1, Math.round(ms / 1000))} s`
  if (minutes < 60)
    return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`
}

/** The message for a confirmed change; none when a new check comes up for the first time. */
export function transitionMessage(check: UptimeCheck, transition: Transition, error: string | null, previousSince: Date | null): string | undefined {
  const name = `<b>${escapeHtml(check.name)}</b>`
  const link = `<a href="${checkUrl(check.id)}">Open in sonar</a>`
  if (transition.to === 'up') {
    if (transition.from === 'pending')
      return undefined
    const lasted = previousSince ? ` after ${formatDuration(transition.at.getTime() - previousSince.getTime())}` : ''
    return [`🟢 ${name} is back up${lasted} (was ${transition.from})`, link].join('\n')
  }
  const headline = transition.to === 'down' ? `🔴 ${name} is down` : `🟠 ${name} is degraded`
  return [headline, ...(error ? [`<code>${escapeHtml(error)}</code>`] : []), escapeHtml(check.url), link].join('\n')
}

/** Best effort: a Telegram failure must not stop the checks. */
export async function notifyTransition(html: string): Promise<void> {
  try {
    const channel = await getTelegramChannel()
    if (!channel)
      return
    const result = await sendTelegramMessage(channel, html)
    if (!result.ok)
      logger.warn({ error: result.error }, 'uptime notification not delivered')
  }
  catch (err) {
    logger.warn({ err }, 'uptime notification failed')
  }
}
