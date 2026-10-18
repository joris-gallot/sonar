import { Hono } from 'hono'
import { z } from 'zod'
import { logger } from '../lib/logger.ts'
import { resolveService } from '../logs/normalize.ts'
import { recordContainers } from '../metrics/store.ts'
import { authenticateHost, limitVectorBody, readVectorBatch } from './vector.ts'

// What Vector reads from Docker's config.v2.json, trimmed to what naming needs (deploy/vector/vector.yaml).
const containerSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{64}$/),
  name: z.string().min(1),
  labels: z.record(z.string(), z.string()).nullish(),
})

export const containerIngest = new Hono()

/**
 * The running containers of a host, every minute: metrics only know containers by id, this names them
 * (with the service their logs are filed under), even those that never log.
 */
containerIngest.post('/containers', limitVectorBody, async (c) => {
  const host = authenticateHost(c.req.header('authorization'))
  if (!host)
    return c.json({ error: 'unauthorized' }, 401)
  const batch = await readVectorBatch(c)
  if ('error' in batch)
    return batch.error

  const containers = batch.events.flatMap((event) => {
    const parsed = containerSchema.safeParse(event)
    if (!parsed.success)
      return []
    const { id, name, labels } = parsed.data
    return [{ host, containerId: id, name: name.replace(/^\//, ''), service: resolveService(labels ?? {}, name) }]
  })
  await recordContainers(containers, new Date())
  const rejected = batch.events.length - containers.length
  if (rejected > 0)
    logger.warn({ host, rejected }, 'dropped invalid container events')
  return c.json({ accepted: containers.length, rejected })
})
