import { createHash } from 'node:crypto'

/**
 * Remembers the last `capacity` keys, oldest forgotten first. Vector's docker_logs source
 * re-sends a container's last line when it stops or restarts (its `since` is inclusive),
 * within a batch or in the next one.
 */
export function createRecentKeys(capacity: number) {
  const keys = new Set<string>()
  return {
    /** True the first time a key is seen; false for a repeat still remembered. */
    add(key: string): boolean {
      if (keys.has(key))
        return false
      keys.add(key)
      if (keys.size > capacity)
        keys.delete(keys.values().next().value!)
      return true
    },
  }
}

/** Identity of a docker_logs event: same container, same nanosecond timestamp, same stream and line. */
export function vectorEventKey(event: unknown): string | undefined {
  if (!event || typeof event !== 'object')
    return undefined
  const { container_id: container, timestamp, stream, message } = event as Record<string, unknown>
  if (typeof container !== 'string' || typeof timestamp !== 'string' || typeof message !== 'string')
    return undefined
  return createHash('sha1').update(`${container}\0${timestamp}\0${String(stream)}\0${message}`).digest('base64')
}
