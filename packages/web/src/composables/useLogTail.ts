import type { Ref } from 'vue'
import type { LogFilters } from './useLogFilters'
import type { LogEntry } from '@/lib/api'
import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { api } from '@/lib/api'

// Oldest live entries are dropped beyond this, so a long session doesn't grow without bound.
const MAX_LIVE_ENTRIES = 2000

export type TailStatus = 'off' | 'connecting' | 'live' | 'reconnecting'

/** Streams new logs matching the filters over SSE while `enabled` is on, newest first. */
export function useLogTail(filters: Ref<LogFilters>, enabled: Ref<boolean>) {
  const entries = shallowRef<LogEntry[]>([])
  const status = ref<TailStatus>('off')
  let source: EventSource | undefined

  function close(): void {
    source?.close()
    source = undefined
  }

  function open(): void {
    const f = filters.value
    const url = api.logs.tail.$url({
      query: {
        service: f.services,
        host: f.hosts,
        ...(f.minLevel !== undefined && { minLevel: String(f.minLevel) }),
        ...(f.search && { search: f.search }),
        ...(f.requestId && { requestId: f.requestId }),
      },
    })
    status.value = 'connecting'
    source = new EventSource(url)
    source.addEventListener('ready', () => {
      status.value = 'live'
    })
    source.addEventListener('logs', (event) => {
      const batch = (JSON.parse(event.data) as LogEntry[]).sort((a, b) => b.ts.localeCompare(a.ts) || b.id - a.id)
      entries.value = [...batch, ...entries.value].slice(0, MAX_LIVE_ENTRIES)
    })
    // EventSource retries on its own; only report it.
    source.addEventListener('error', () => {
      status.value = source?.readyState === EventSource.CLOSED ? 'off' : 'reconnecting'
    })
  }

  function clear(): void {
    entries.value = []
  }

  watch([enabled, filters], () => {
    close()
    clear()
    if (enabled.value)
      open()
    else
      status.value = 'off'
  }, { immediate: true })

  onScopeDispose(close)

  return { entries, status, clear }
}
