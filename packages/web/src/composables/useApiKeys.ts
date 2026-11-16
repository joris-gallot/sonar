import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { authClient } from '@/lib/auth'

const KEYS_KEY = ['settings', 'api-keys']

async function data<T>(promise: Promise<{ data: T | null, error: { message?: string } | null }>): Promise<T> {
  const { data, error } = await promise
  if (error || data === null)
    throw new Error(error?.message ?? 'Request failed')
  return data
}

export function useApiKeys() {
  return useQuery({
    queryKey: KEYS_KEY,
    queryFn: async () => (await data(authClient.apiKey.list())).apiKeys.toSorted((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
  })
}

export function useCreateApiKey() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => data(authClient.apiKey.create({ name })),
    onSuccess: () => client.invalidateQueries({ queryKey: KEYS_KEY }),
  })
}

export function useRenameApiKey() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ keyId, name }: { keyId: string, name: string }) => data(authClient.apiKey.update({ keyId, name })),
    onSuccess: () => client.invalidateQueries({ queryKey: KEYS_KEY }),
  })
}

export function useRevokeApiKey() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (keyId: string) => data(authClient.apiKey.delete({ keyId })),
    onSuccess: () => client.invalidateQueries({ queryKey: KEYS_KEY }),
  })
}
