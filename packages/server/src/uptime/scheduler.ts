import type { UptimeCheck } from '../db/schemas/index.ts'
import { logger } from '../lib/logger.ts'
import { notifyTransition, transitionMessage } from './notify.ts'
import { probe as defaultProbe } from './probe.ts'
import { deleteResultsBefore, listChecks, recordResult } from './store.ts'

const TICK_MS = 5000
const DAY_MS = 24 * 60 * 60 * 1000
const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000

const running = new Set<number>()

/** Probes one check, stores the result and announces a confirmed change. */
export async function runCheck(check: UptimeCheck, probe = defaultProbe, notify = notifyTransition): Promise<void> {
  const result = await probe(check.url, check.timeoutSeconds)
  const recorded = await recordResult(check.id, result, new Date())
  if (!recorded?.transition)
    return
  logger.info({ check: check.name, from: recorded.transition.from, to: recorded.transition.to, error: result.error }, 'uptime check changed state')
  const message = transitionMessage(recorded.check, recorded.transition, result.error, check.statusSince)
  if (message)
    await notify(message)
}

async function tick(): Promise<void> {
  const now = Date.now()
  let checks: UptimeCheck[]
  try {
    checks = await listChecks()
  }
  catch (err) {
    logger.error({ err }, 'uptime checks could not be loaded')
    return
  }
  for (const check of checks) {
    // A tick of slack, so a 60 s check doesn't slip to 65 s every other run.
    const due = !check.lastCheckedAt || now - check.lastCheckedAt.getTime() >= check.intervalSeconds * 1000 - TICK_MS / 2
    if (!due || running.has(check.id))
      continue
    running.add(check.id)
    runCheck(check)
      .catch(err => logger.error({ err, check: check.name }, 'uptime check failed to run'))
      .finally(() => running.delete(check.id))
  }
}

async function purge(retentionDays: number): Promise<void> {
  try {
    const deleted = await deleteResultsBefore(new Date(Date.now() - retentionDays * DAY_MS))
    if (deleted > 0)
      logger.info({ deleted }, 'deleted expired uptime results')
  }
  catch (err) {
    logger.error({ err }, 'uptime retention failed')
  }
}

/** Runs the checks when they are due, and deletes results older than `retentionDays`. */
export function scheduleUptime(retentionDays: number): void {
  void tick()
  setInterval(() => void tick(), TICK_MS).unref()
  void purge(retentionDays)
  setInterval(() => void purge(retentionDays), RETENTION_INTERVAL_MS).unref()
}
