// Postgres rejects NUL in text and jsonb, and one such value would fail the whole insert.
export function stripNul<T>(value: T): T {
  if (typeof value === 'string')
    return value.replaceAll('\0', '') as T
  if (Array.isArray(value))
    return value.map(stripNul) as T
  // Plain objects only: a Date (or any class instance) is left as it is.
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [stripNul(k), stripNul(v)])) as T
  return value
}
