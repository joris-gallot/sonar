import type { InferRequestType, InferResponseType } from 'hono/client'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { api, unwrap } from '@/lib/api'

export type AlertRule = InferResponseType<typeof api.alerts.rules.$get, 200>[number]
export type AlertRuleInput = InferRequestType<typeof api.alerts.rules.$post>['json']
export type AlertEvent = InferResponseType<typeof api.alerts.events.$get, 200>[number]
export type TelegramSettings = InferResponseType<typeof api.settings.telegram.$get, 200>

const RULES_KEY = ['alerts', 'rules']
const EVENTS_KEY = ['alerts', 'events']
const TELEGRAM_KEY = ['settings', 'telegram']

export function useAlertRules() {
  return useQuery({ queryKey: RULES_KEY, queryFn: () => unwrap(api.alerts.rules.$get()) })
}

export function useAlertEvents() {
  return useQuery({ queryKey: EVENTS_KEY, queryFn: () => unwrap(api.alerts.events.$get({ query: {} })), refetchInterval: 30_000 })
}

export function useSaveRule() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id?: string, input: AlertRuleInput }) => id
      ? unwrap(api.alerts.rules[':id'].$put({ param: { id }, json: input }))
      : unwrap(api.alerts.rules.$post({ json: input })),
    onSuccess: () => client.invalidateQueries({ queryKey: RULES_KEY }),
  })
}

export function useDeleteRule() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(api.alerts.rules[':id'].$delete({ param: { id } })),
    onSuccess: () => client.invalidateQueries({ queryKey: RULES_KEY }),
  })
}

export function useTelegramSettings() {
  return useQuery({ queryKey: TELEGRAM_KEY, queryFn: () => unwrap(api.settings.telegram.$get()) })
}

export function useSaveTelegram() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { botToken?: string, chatId: string }) => unwrap(api.settings.telegram.$put({ json: input })),
    onSuccess: data => client.setQueryData(TELEGRAM_KEY, data),
  })
}

export function useRemoveTelegram() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(api.settings.telegram.$delete()),
    onSuccess: data => client.setQueryData(TELEGRAM_KEY, data),
  })
}

export function useTestTelegram() {
  return useMutation({ mutationFn: () => unwrap(api.settings.telegram.test.$post()) })
}

/** Services and hosts seen during the last week, to pick from when writing a rule. */
export function useRecentFacets() {
  return useQuery({
    queryKey: ['facets', 'week'],
    queryFn: () => {
      const to = new Date()
      const from = new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000)
      return unwrap(api.logs.facets.$get({ query: { from: from.toISOString(), to: to.toISOString() } }))
    },
    staleTime: 5 * 60 * 1000,
  })
}
