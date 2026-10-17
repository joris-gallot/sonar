import type { InferResponseType } from 'hono/client'
import type { MaybeRefOrGetter } from 'vue'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, toValue } from 'vue'
import { api, unwrap } from '@/lib/api'

export type Site = InferResponseType<typeof api.traffic.sites.$get, 200>[number]
export type Overview = InferResponseType<(typeof api.traffic.sites)[':id']['overview']['$get'], 200>
export type BreakdownRow = InferResponseType<(typeof api.traffic.sites)[':id']['breakdown']['$get'], 200>[number]
export type Dimension = 'path' | 'referrer' | 'browser' | 'os' | 'device' | 'country' | 'language' | 'hostname' | 'event'

export const RANGES = [
  { key: 'today', label: 'Today' },
  { key: '24h', label: '24 hours' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: '90d', label: '90 days' },
] as const
export type RangeKey = (typeof RANGES)[number]['key']

const DAY_MS = 24 * 60 * 60 * 1000
const TIME_ZONE = new Intl.DateTimeFormat().resolvedOptions().timeZone

/** The range as the API takes it, ending now; "today" starts at local midnight. */
export function resolveRange(key: RangeKey, now = Date.now()) {
  const to = new Date(now)
  let from: Date
  if (key === 'today') {
    from = new Date(now)
    from.setHours(0, 0, 0, 0)
  }
  else {
    const days = key === '24h' ? 1 : Number.parseInt(key)
    from = new Date(now - days * DAY_MS)
  }
  return { from: from.toISOString(), to: to.toISOString(), tz: TIME_ZONE }
}

const SITES_KEY = ['traffic', 'sites']

export function useSites() {
  return useQuery({ queryKey: SITES_KEY, queryFn: () => unwrap(api.traffic.sites.$get()) })
}

async function unwrapOrThrow<T>(request: Promise<Response>): Promise<T> {
  const res = await request
  const body = await res.json() as T | { error?: string }
  if (!res.ok)
    throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`)
  return body as T
}

export function useSaveSite() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id?: string, input: { name: string, domains: string[], id?: string } }) => id
      ? unwrapOrThrow<Site>(api.traffic.sites[':id'].$put({ param: { id }, json: { name: input.name, domains: input.domains } }))
      : unwrapOrThrow<Site>(api.traffic.sites.$post({ json: input })),
    onSuccess: () => client.invalidateQueries({ queryKey: SITES_KEY }),
  })
}

export function useDeleteSite() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(api.traffic.sites[':id'].$delete({ param: { id } })),
    onSuccess: () => client.invalidateQueries({ queryKey: SITES_KEY }),
  })
}

type RangeQuery = ReturnType<typeof resolveRange>

export function useOverview(siteId: MaybeRefOrGetter<string | undefined>, range: MaybeRefOrGetter<RangeQuery>) {
  return useQuery({
    queryKey: ['traffic', 'overview', computed(() => toValue(siteId)), computed(() => toValue(range))],
    queryFn: () => unwrap(api.traffic.sites[':id'].overview.$get({ param: { id: toValue(siteId)! }, query: toValue(range) })),
    enabled: computed(() => !!toValue(siteId)),
    placeholderData: keepPreviousData,
  })
}

export function useBreakdown(siteId: MaybeRefOrGetter<string | undefined>, range: MaybeRefOrGetter<RangeQuery>, dimension: MaybeRefOrGetter<Dimension>) {
  return useQuery({
    queryKey: ['traffic', 'breakdown', computed(() => toValue(siteId)), computed(() => toValue(range)), computed(() => toValue(dimension))],
    queryFn: () => unwrap(api.traffic.sites[':id'].breakdown.$get({ param: { id: toValue(siteId)! }, query: { ...toValue(range), dimension: toValue(dimension), limit: '10' } })),
    enabled: computed(() => !!toValue(siteId)),
    placeholderData: keepPreviousData,
  })
}

export function useEvents(siteId: MaybeRefOrGetter<string | undefined>, range: MaybeRefOrGetter<RangeQuery>) {
  return useQuery({
    queryKey: ['traffic', 'events', computed(() => toValue(siteId)), computed(() => toValue(range))],
    queryFn: () => unwrap(api.traffic.sites[':id'].events.$get({ param: { id: toValue(siteId)! }, query: toValue(range) })),
    enabled: computed(() => !!toValue(siteId)),
    placeholderData: keepPreviousData,
  })
}

export function useEventProperties(siteId: MaybeRefOrGetter<string | undefined>, range: MaybeRefOrGetter<RangeQuery>, event: MaybeRefOrGetter<string | undefined>, property: MaybeRefOrGetter<string | undefined>) {
  return useQuery({
    queryKey: ['traffic', 'properties', computed(() => toValue(siteId)), computed(() => toValue(range)), computed(() => toValue(event)), computed(() => toValue(property))],
    queryFn: () => unwrap(api.traffic.sites[':id'].properties.$get({
      param: { id: toValue(siteId)! },
      query: { ...toValue(range), event: toValue(event)!, ...(toValue(property) && { property: toValue(property) }) },
    })),
    enabled: computed(() => !!toValue(siteId) && !!toValue(event)),
    placeholderData: keepPreviousData,
  })
}
