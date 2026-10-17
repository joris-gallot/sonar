import type { Ref } from 'vue'
import type { LogFilters } from './useLogFilters'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/vue-query'
import { computed, ref, watch } from 'vue'
import { api, unwrap } from '@/lib/api'
import { resolveRange } from '@/lib/time'

const PAGE_SIZE = '200'

export function useLogData(filters: Ref<LogFilters>) {
  // Relative ranges ("last hour") are pinned to the moment filters change or the user refreshes,
  // so pages fetched while scrolling all share the same window.
  const now = ref(Date.now())
  watch(filters, () => {
    now.value = Date.now()
  })

  const range = computed(() => resolveRange(filters.value.range, now.value))

  const chronological = computed(() => !!filters.value.requestId)

  const query = computed(() => {
    const f = filters.value
    return {
      from: range.value.from.toISOString(),
      to: range.value.to.toISOString(),
      service: f.services,
      host: f.hosts,
      ...(f.minLevel !== undefined && { minLevel: String(f.minLevel) }),
      ...(f.search && { search: f.search }),
      ...(f.requestId && { requestId: f.requestId }),
    }
  })

  const logs = useInfiniteQuery({
    queryKey: ['logs', query],
    // A single request reads best in the order it happened.
    queryFn: ({ pageParam }) => unwrap(api.logs.$get({ query: { ...query.value, limit: PAGE_SIZE, order: chronological.value ? 'asc' : 'desc', ...(pageParam && { cursor: pageParam }) } })),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  })

  const histogram = useQuery({
    queryKey: ['histogram', query],
    queryFn: () => unwrap(api.logs.histogram.$get({ query: query.value })),
    placeholderData: keepPreviousData,
  })

  // Each list is narrowed by the other selection: picking a host offers only its services.
  const facetsQuery = computed(() => ({ from: query.value.from, to: query.value.to, service: query.value.service, host: query.value.host }))
  const facets = useQuery({
    queryKey: ['facets', facetsQuery],
    queryFn: () => unwrap(api.logs.facets.$get({ query: facetsQuery.value })),
    placeholderData: keepPreviousData,
  })

  const entries = computed(() => logs.data.value?.pages.flatMap(page => page.entries) ?? [])
  const total = computed(() => histogram.data.value?.buckets.reduce((sum, b) => sum + Object.values(b.levels).reduce((a, n) => a + n, 0), 0) ?? 0)

  function refresh(): void {
    now.value = Date.now()
  }

  return { range, logs, entries, total, chronological, histogram, facets, refresh }
}
