import type { LogEntry, LogFilters } from './store.ts'

export type LiveFilters = Omit<LogFilters, 'from' | 'to'>

type Listener = (entries: LogEntry[]) => void

/**
 * In-process fan-out of freshly ingested logs to live-tail subscribers.
 * Single instance only: with several server replicas this would need Postgres LISTEN/NOTIFY.
 */
export function createLogBus() {
  const listeners = new Set<Listener>()
  const closing = new AbortController()
  return {
    publish(entries: LogEntry[]): void {
      if (entries.length === 0)
        return
      for (const listener of listeners)
        listener(entries)
    },
    subscribe(listener: Listener): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    get size(): number {
      return listeners.size
    },
    /** Aborted on shutdown: live tails end, and their EventSource reconnects to the next instance. */
    get closing(): AbortSignal {
      return closing.signal
    },
    close(): void {
      closing.abort()
    },
  }
}

export const logBus = createLogBus()

/** Same semantics as the SQL filters of LogStore.query, applied in memory. */
export function matchesFilters(entry: LogEntry, filters: LiveFilters): boolean {
  if (filters.services?.length && !filters.services.includes(entry.service))
    return false
  if (filters.hosts?.length && !filters.hosts.includes(entry.host))
    return false
  if (filters.minLevel !== undefined && entry.level < filters.minLevel)
    return false
  if (filters.search && !entry.msg.toLowerCase().includes(filters.search.toLowerCase()))
    return false
  if (filters.requestId && entry.requestId !== filters.requestId)
    return false
  return true
}
