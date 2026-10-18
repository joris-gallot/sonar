import { Hono } from 'hono'
import { logger } from '../lib/logger.ts'
import { createRecentKeys, vectorEventKey } from '../logs/dedupe.ts'
import { logStore } from '../logs/index.ts'
import { logBus } from '../logs/live.ts'
import { normalizeVectorEvent } from '../logs/normalize.ts'
import { authenticateHost, limitVectorBody, readVectorBatch } from './vector.ts'

// A few minutes of traffic: enough to catch Vector's re-sent lines, bounded in memory.
const recentEvents = createRecentKeys(50_000)

export const logIngest = new Hono()

logIngest.post(
  '/logs',
  limitVectorBody,
  async (c) => {
    const host = authenticateHost(c.req.header('authorization'))
    if (!host)
      return c.json({ error: 'unauthorized' }, 401)
    const batch = await readVectorBatch(c)
    if ('error' in batch)
      return batch.error
    const events = batch.events

    const receivedAt = new Date()
    let duplicates = 0
    const batchKeys = new Set<string>()
    const entries = events.flatMap((event) => {
      const key = vectorEventKey(event)
      if (key && (recentEvents.has(key) || batchKeys.has(key))) {
        duplicates++
        return []
      }
      if (key)
        batchKeys.add(key)
      return normalizeVectorEvent(event, host, receivedAt) ?? []
    })
    logBus.publish(await logStore.insert(entries))
    // Only once stored: a failed batch is retried by Vector and must not be taken for repeats.
    for (const key of batchKeys)
      recentEvents.add(key)

    const rejected = events.length - entries.length - duplicates
    if (rejected > 0)
      logger.warn({ host, rejected }, 'dropped invalid log events')
    return c.json({ accepted: entries.length, rejected, duplicates })
  },
)
