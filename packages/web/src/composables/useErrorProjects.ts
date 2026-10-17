import type { InferResponseType } from 'hono/client'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { api, unwrap } from '@/lib/api'

export type ErrorProject = InferResponseType<typeof api.errors.projects.$get, 200>[number]

const PROJECTS_KEY = ['errors', 'projects']

export function useErrorProjects() {
  return useQuery({ queryKey: PROJECTS_KEY, queryFn: () => unwrap(api.errors.projects.$get()), refetchInterval: 60_000 })
}

export function useCreateErrorProject() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (name: string) => {
      const res = await api.errors.projects.$post({ json: { name } })
      const body = await res.json()
      if (!res.ok)
        throw new Error('error' in body ? String(body.error) : `HTTP ${res.status}`)
      return body as Exclude<typeof body, { error: string }>
    },
    onSuccess: () => client.invalidateQueries({ queryKey: PROJECTS_KEY }),
  })
}

export function useDeleteErrorProject() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => unwrap(api.errors.projects[':id'].$delete({ param: { id: String(id) } })),
    onSuccess: () => client.invalidateQueries({ queryKey: PROJECTS_KEY }),
  })
}
