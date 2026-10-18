import type { InferResponseType } from 'hono/client'
import type { MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, toValue } from 'vue'
import { api, unwrap } from '@/lib/api'

export type UptimeCheck = InferResponseType<typeof api.uptime.checks.$get, 200>[number]
export type UptimeDetail = InferResponseType<(typeof api.uptime.checks)[':id']['$get'], 200>
export type UptimeState = UptimeCheck['status']

export interface CheckInput {
  name: string
  url: string
  intervalSeconds: number
  timeoutSeconds: number
}

const UPTIME_KEY = ['uptime']
const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone

export function useUptimeChecks() {
  return useQuery({
    queryKey: [...UPTIME_KEY, 'checks', timeZone],
    queryFn: () => unwrap(api.uptime.checks.$get({ query: { tz: timeZone } })),
    refetchInterval: 30_000,
  })
}

export function useUptimeCheck(id: MaybeRefOrGetter<number>) {
  return useQuery({
    queryKey: computed(() => [...UPTIME_KEY, 'check', toValue(id)]),
    queryFn: () => unwrap(api.uptime.checks[':id'].$get({ param: { id: String(toValue(id)) } })),
    refetchInterval: 30_000,
  })
}

/** Checks down right now, for the nav badge. */
export function useDownCount() {
  const checks = useUptimeChecks()
  return computed(() => (checks.data.value ?? []).filter(c => c.status === 'down').length)
}

export function useCreateCheck() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: CheckInput) => {
      const res = await api.uptime.checks.$post({ json: input })
      const body = await res.json()
      if (!res.ok)
        throw new Error('error' in body ? String(body.error) : `HTTP ${res.status}`)
      return body
    },
    onSuccess: () => client.invalidateQueries({ queryKey: UPTIME_KEY }),
  })
}

export function useDeleteCheck() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => unwrap(api.uptime.checks[':id'].$delete({ param: { id: String(id) } })),
    onSuccess: () => client.invalidateQueries({ queryKey: UPTIME_KEY }),
  })
}
