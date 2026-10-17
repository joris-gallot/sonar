import { apiKeyClient } from '@better-auth/api-key/client'
import { createAuthClient } from 'better-auth/vue'

export const authClient = createAuthClient({ baseURL: window.location.origin, plugins: [apiKeyClient()] })

export interface SessionUser {
  email: string
  name: string
}

// Cached for the page's lifetime: the router guard runs on every filter change (they live in the URL).
let current: SessionUser | null | undefined

export async function currentUser(): Promise<SessionUser | null> {
  if (current === undefined) {
    const { data } = await authClient.getSession()
    current = data?.user ?? null
  }
  return current
}

export function setCurrentUser(user: SessionUser | null): void {
  current = user
}

export async function needsSetup(): Promise<boolean> {
  const res = await fetch('/api/setup')
  const body = await res.json() as { needsSetup: boolean }
  return body.needsSetup
}

export async function signOut(): Promise<void> {
  await authClient.signOut()
  current = null
}
