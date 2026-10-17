import { logger } from '../lib/logger.ts'
import { deleteWebEventsBefore } from './store.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const INTERVAL_MS = 6 * 60 * 60 * 1000

async function purge(retentionDays: number): Promise<void> {
  try {
    const deleted = await deleteWebEventsBefore(new Date(Date.now() - retentionDays * DAY_MS))
    if (deleted > 0)
      logger.info({ deleted }, 'deleted expired traffic events')
  }
  catch (err) {
    logger.error({ err }, 'traffic event retention failed')
  }
}

/** Deletes pageviews and events older than `retentionDays`, at startup then every few hours. */
export function scheduleTrafficRetention(retentionDays: number): void {
  void purge(retentionDays)
  setInterval(() => void purge(retentionDays), INTERVAL_MS).unref()
}
