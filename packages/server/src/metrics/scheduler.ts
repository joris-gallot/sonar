import { flushScrapes } from '../ingest/metrics.ts'
import { logger } from '../lib/logger.ts'
import { compactBefore, deleteMetricsBefore } from './store.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const FLUSH_MS = 10_000
const MAINTENANCE_MS = 60 * 60 * 1000
// Raw scrapes are kept this long, for the detail of recent hours; older ones become 5-minute averages.
export const RAW_DAYS = 2

async function maintain(retentionDays: number): Promise<void> {
  try {
    const now = Date.now()
    const compacted = await compactBefore(new Date(now - RAW_DAYS * DAY_MS))
    const deleted = await deleteMetricsBefore(new Date(now - retentionDays * DAY_MS))
    if (compacted.hosts || compacted.containers || deleted)
      logger.info({ compacted, deleted }, 'compacted and expired metrics')
  }
  catch (err) {
    logger.error({ err }, 'metrics maintenance failed')
  }
}

/** Stores scrapes left waiting for their second half, compacts old rows hourly and deletes expired ones. */
export function scheduleMetrics(retentionDays: number): void {
  setInterval(() => void flushScrapes().catch(err => logger.error({ err }, 'storing metrics failed')), FLUSH_MS).unref()
  void maintain(retentionDays)
  setInterval(() => void maintain(retentionDays), MAINTENANCE_MS).unref()
}
