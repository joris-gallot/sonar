import type { Buffer } from 'node:buffer'
import { createHash, timingSafeEqual } from 'node:crypto'

const digest = (value: string): Buffer => createHash('sha256').update(value).digest()

/** Resolves an `Authorization: Bearer` header to the name bound to its token (token → name map). */
export function createBearerAuth(tokens: Map<string, string>) {
  const digests = [...tokens].map(([token, name]) => ({ digest: digest(token), name }))
  return (header: string | undefined): string | undefined => {
    const token = header?.match(/^Bearer (.+)$/)?.[1]
    if (!token)
      return undefined
    const candidate = digest(token)
    // Compare against every token so timing doesn't reveal which one matched.
    let name: string | undefined
    for (const entry of digests) {
      if (timingSafeEqual(candidate, entry.digest))
        name = entry.name
    }
    return name
  }
}
