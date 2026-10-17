import type { InferResponseType } from 'hono/client'
import type { MaybeRefOrGetter } from 'vue'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, toValue } from 'vue'
import { api, unwrap } from '@/lib/api'

export type ErrorIssue = InferResponseType<typeof api.errors.issues.$get, 200>['issues'][number]
export type IssueDetail = InferResponseType<(typeof api.errors.issues)[':id']['$get'], 200>
export type ErrorEventDetail = NonNullable<IssueDetail['latest']>
export type IssueStatus = ErrorIssue['status']

export interface IssueFilters {
  status: IssueStatus | 'all'
  projects: string[]
  search: string
}

const ERRORS_KEY = ['errors']

export function useIssues(filters: MaybeRefOrGetter<IssueFilters>, projectIds: MaybeRefOrGetter<number[]>) {
  const query = computed(() => {
    const f = toValue(filters)
    return {
      ...(f.status !== 'all' && { status: f.status }),
      project: toValue(projectIds).map(String),
      ...(f.search && { q: f.search }),
    }
  })
  return useQuery({
    queryKey: [...ERRORS_KEY, 'issues', query],
    queryFn: () => unwrap(api.errors.issues.$get({ query: query.value })),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  })
}

/** Unresolved issues, for the header badge. */
export function useUnresolvedErrorCount() {
  const list = useQuery({
    queryKey: [...ERRORS_KEY, 'summary'],
    queryFn: () => unwrap(api.errors.issues.$get({ query: { status: 'unresolved', project: [], limit: '1' } })),
    refetchInterval: 60_000,
  })
  return computed(() => list.data.value?.counts.unresolved ?? 0)
}

export function useIssue(id: MaybeRefOrGetter<number | undefined>) {
  return useQuery({
    queryKey: [...ERRORS_KEY, 'issue', computed(() => toValue(id))],
    queryFn: () => unwrap(api.errors.issues[':id'].$get({ param: { id: String(toValue(id)) } })),
    enabled: computed(() => toValue(id) !== undefined),
  })
}

/** One event in full, for the occurrences other than the latest (which comes with the issue). */
export function useErrorEvent(id: MaybeRefOrGetter<number | undefined>) {
  return useQuery({
    queryKey: [...ERRORS_KEY, 'event', computed(() => toValue(id))],
    queryFn: () => unwrap(api.errors.events[':id'].$get({ param: { id: String(toValue(id)) } })),
    enabled: computed(() => toValue(id) !== undefined),
    staleTime: Infinity,
  })
}

export function useSetIssueStatus() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, status }: { id: number, status: IssueStatus }) => unwrap(api.errors.issues[':id'].$patch({ param: { id: String(id) }, json: { status } })),
    onSuccess: () => client.invalidateQueries({ queryKey: ERRORS_KEY }),
  })
}
