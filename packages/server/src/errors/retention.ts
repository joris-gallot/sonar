import { logger } from '../lib/logger.ts'
import { purgeSourceMaps } from './sourcemaps.ts'
import { deleteEventsBefore } from './store.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const INTERVAL_MS = 6 * 60 * 60 * 1000

async function purge(retentionDays: number): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - retentionDays * DAY_MS)
    const deleted = await deleteEventsBefore(cutoff)
    await purgeSourceMaps(cutoff, new Date(Date.now() - DAY_MS))
    if (deleted > 0)
      logger.info({ deleted }, 'deleted expired error events')
  }
  catch (err) {
    logger.error({ err }, 'error event retention failed')
  }
}

/** Deletes error events older than `retentionDays`, at startup then every few hours. */
export function scheduleErrorRetention(retentionDays: number): void {
  void purge(retentionDays)
  setInterval(() => void purge(retentionDays), INTERVAL_MS).unref()
}
