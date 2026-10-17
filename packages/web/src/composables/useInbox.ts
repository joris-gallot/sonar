import type { InferResponseType } from 'hono/client'
import type { MaybeRefOrGetter } from 'vue'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, toValue } from 'vue'
import { api, unwrap } from '@/lib/api'

export type InboxItem = InferResponseType<typeof api.inbox.$get, 200>['items'][number]
export type InboxDetail = InferResponseType<(typeof api.inbox)[':id']['$get'], 200>
export type InboxReport = InboxDetail['reports'][number]
export type InboxStatus = InboxItem['status']
export type KaneoSettings = InferResponseType<typeof api.settings.kaneo.$get, 200>

export interface InboxFilters {
  status: InboxStatus | 'all'
  apps: string[]
  kind: 'all' | 'crash' | 'feedback'
}

export const isFeedback = (item: Pick<InboxItem, 'kind'>): boolean => item.kind !== 'crash'

const INBOX_KEY = ['inbox']
const KANEO_KEY = ['settings', 'kaneo']

export function useInboxItems(filters: MaybeRefOrGetter<InboxFilters>) {
  const query = computed(() => {
    const f = toValue(filters)
    return {
      ...(f.status !== 'all' && { status: f.status }),
      kind: f.kind === 'all' ? [] : f.kind === 'crash' ? ['crash' as const] : ['bug' as const, 'feature' as const],
      app: f.apps,
    }
  })
  return useQuery({
    queryKey: [...INBOX_KEY, 'list', query],
    queryFn: () => unwrap(api.inbox.$get({ query: query.value })),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  })
}

/** Items waiting for triage, for the header badge. */
export function useNewInboxCount() {
  const list = useQuery({
    queryKey: [...INBOX_KEY, 'summary'],
    queryFn: () => unwrap(api.inbox.$get({ query: { status: 'new', limit: '1' } })),
    refetchInterval: 60_000,
  })
  return computed(() => list.data.value?.counts.new ?? 0)
}

export function useInboxItem(id: MaybeRefOrGetter<number | undefined>) {
  return useQuery({
    queryKey: [...INBOX_KEY, 'item', computed(() => toValue(id))],
    queryFn: () => unwrap(api.inbox[':id'].$get({ param: { id: String(toValue(id)) } })),
    enabled: computed(() => toValue(id) !== undefined),
  })
}

export function useSetInboxStatus() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, status }: { id: number, status: InboxStatus }) => unwrap(api.inbox[':id'].$patch({ param: { id: String(id) }, json: { status } })),
    onSuccess: () => client.invalidateQueries({ queryKey: INBOX_KEY }),
  })
}

export function useKaneoProjects(enabled: MaybeRefOrGetter<boolean>) {
  return useQuery({
    queryKey: [...INBOX_KEY, 'kaneo-projects'],
    queryFn: () => unwrap(api.inbox.kaneo.projects.$get()),
    enabled: computed(() => toValue(enabled)),
    staleTime: 5 * 60 * 1000,
  })
}

export function useCreateKaneoTask() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, projectId }: { id: number, projectId: string }) => unwrap(api.inbox[':id'].kaneo.$post({ param: { id: String(id) }, json: { projectId } })),
    onSuccess: () => client.invalidateQueries({ queryKey: INBOX_KEY }),
  })
}

export function useKaneoSettings() {
  return useQuery({ queryKey: KANEO_KEY, queryFn: () => unwrap(api.settings.kaneo.$get()) })
}

export function useSaveKaneo() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { url: string, apiKey?: string, workspaceId: string }) => unwrap(api.settings.kaneo.$put({ json: input })),
    onSuccess: (data) => {
      client.setQueryData(KANEO_KEY, data)
      void client.invalidateQueries({ queryKey: [...INBOX_KEY, 'kaneo-projects'] })
    },
  })
}

export function useRemoveKaneo() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(api.settings.kaneo.$delete()),
    onSuccess: data => client.setQueryData(KANEO_KEY, data),
  })
}
