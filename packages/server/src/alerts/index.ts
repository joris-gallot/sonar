import { desc, eq } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { alertEvent, alertRule } from '../db/schemas/index.ts'
import { env } from '../lib/env.ts'
import { logger } from '../lib/logger.ts'
import { logStore } from '../logs/index.ts'
import { logBus } from '../logs/live.ts'
import { hostWindows, latestHosts } from '../metrics/store.ts'
import { createAlertEngine } from './engine.ts'
import { getTelegramChannel } from './settings.ts'
import { sendTelegramMessage } from './telegram.ts'

const SILENCE_CHECK_MS = 30_000

export const alertEngine = createAlertEngine({
  loadRules: () => db.select().from(alertRule).orderBy(alertRule.createdAt),
  countLogs: filters => logStore.count(filters),
  hostsLastSeen: async () => (await latestHosts()).map(h => ({ host: h.host, ts: h.ts })),
  hostWindows: minutes => hostWindows(minutes),
  notify: async (html) => {
    const channel = await getTelegramChannel()
    return channel ? sendTelegramMessage(channel, html) : { ok: false, error: 'Telegram is not configured' }
  },
  recordEvent: async (event) => {
    await db.insert(alertEvent).values(event)
  },
  markFired: async (ruleId, at) => {
    await db.update(alertRule).set({ lastFiredAt: at }).where(eq(alertRule.id, ruleId))
  },
  onError: err => logger.error({ err }, 'alert evaluation failed'),
  baseUrl: env.BASE_URL,
})

/** Loads the rules, then evaluates every ingested batch, and checks silences and metrics on a timer. */
export async function startAlerts(): Promise<void> {
  await alertEngine.reload()
  logBus.subscribe(entries => alertEngine.handle(entries))
  setInterval(() => {
    alertEngine.checkSilences().catch(err => logger.error({ err }, 'silence check failed'))
    alertEngine.checkMetrics().catch(err => logger.error({ err }, 'metric alert check failed'))
  }, SILENCE_CHECK_MS).unref()
}

export function recentAlertEvents(limit: number) {
  return db.select().from(alertEvent).orderBy(desc(alertEvent.firedAt), desc(alertEvent.id)).limit(limit)
}
