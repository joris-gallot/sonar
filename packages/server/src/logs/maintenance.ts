import type { LogStore } from './store.ts'
import { logger } from '../lib/logger.ts'
import { startOfUtcDay } from './store.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
// Partitions ahead of today, so ingest keeps working even if the job stops running for a while.
const DAYS_AHEAD = 7
// Several runs a day: a missed run (restart, DB hiccup) never leaves a gap.
const INTERVAL_MS = 6 * HOUR_MS

/**
 * Keeps today plus `retentionDays` full days of logs: creates upcoming daily partitions
 * (including yesterday, for late logs) and drops the expired ones.
 */
export async function runLogMaintenance(store: LogStore, now: Date, retentionDays: number): Promise<string[]> {
  await store.ensurePartitions(new Date(now.getTime() - DAY_MS), new Date(now.getTime() + DAYS_AHEAD * DAY_MS))
  return store.dropPartitionsBefore(new Date(startOfUtcDay(now).getTime() - retentionDays * DAY_MS))
}

/** Runs the maintenance in-process every few hours; the first run happens before ingest starts. */
export function scheduleLogMaintenance(store: LogStore, retentionDays: number): void {
  setInterval(async () => {
    try {
      const dropped = await runLogMaintenance(store, new Date(), retentionDays)
      if (dropped.length > 0)
        logger.info({ dropped }, 'dropped expired log partitions')
    }
    catch (err) {
      logger.error({ err }, 'log maintenance failed')
    }
  }, INTERVAL_MS).unref()
}
