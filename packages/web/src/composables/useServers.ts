import type { InferResponseType } from 'hono/client'
import type { MaybeRefOrGetter } from 'vue'
import { keepPreviousData, useQuery } from '@tanstack/vue-query'
import { computed, toValue } from 'vue'
import { api, unwrap } from '@/lib/api'

export type HostSummary = InferResponseType<typeof api.servers.hosts.$get, 200>[number]
export type HostDetail = InferResponseType<(typeof api.servers.hosts)[':host']['$get'], 200>
export type HostPoint = HostDetail['series'][number]
export type ContainerRow = HostDetail['containers'][number]

export const SERVER_RANGES = [
  { key: '1h', label: '1 hour', ms: 3600_000 },
  { key: '6h', label: '6 hours', ms: 6 * 3600_000 },
  { key: '24h', label: '24 hours', ms: 24 * 3600_000 },
  { key: '7d', label: '7 days', ms: 7 * 24 * 3600_000 },
  { key: '30d', label: '30 days', ms: 30 * 24 * 3600_000 },
] as const
export type ServerRangeKey = (typeof SERVER_RANGES)[number]['key']

// A host that sent nothing for this long is shown as silent (Vector stopped, or the VPS is down).
export const STALE_MS = 2 * 60_000

const SERVERS_KEY = ['servers']

export function useHosts() {
  return useQuery({ queryKey: [...SERVERS_KEY, 'hosts'], queryFn: () => unwrap(api.servers.hosts.$get()), refetchInterval: 30_000 })
}

export function useHostDetail(host: MaybeRefOrGetter<string | undefined>, range: MaybeRefOrGetter<ServerRangeKey>) {
  return useQuery({
    queryKey: computed(() => [...SERVERS_KEY, 'host', toValue(host), toValue(range)]),
    queryFn: () => {
      const ms = SERVER_RANGES.find(r => r.key === toValue(range))!.ms
      const now = Date.now()
      return unwrap(api.servers.hosts[':host'].$get({ param: { host: toValue(host)! }, query: { from: new Date(now - ms).toISOString(), to: new Date(now).toISOString() } }))
    },
    enabled: computed(() => !!toValue(host)),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  })
}

/** Hosts silent for a while, for the nav badge. */
export function useSilentHostCount() {
  const hosts = useHosts()
  return computed(() => (hosts.data.value ?? []).filter(h => Date.now() - new Date(h.ts).getTime() > STALE_MS).length)
}
