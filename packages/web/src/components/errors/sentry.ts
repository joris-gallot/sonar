// Readers for the Sentry event payload, which is stored as the SDK sent it.

export type Json = Record<string, unknown>

export const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)
export const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value : undefined

export interface Frame {
  function?: string
  file?: string
  line?: number
  column?: number
  inApp: boolean
  context?: { line: number, code: string, current: boolean }[]
}

export interface ExceptionInfo {
  type: string
  value?: string
  mechanism?: string
  handled?: boolean
  // Innermost first: where it broke at the top.
  frames: Frame[]
}

function frameOf(raw: Json): Frame {
  const line = typeof raw.lineno === 'number' ? raw.lineno : undefined
  const pre = Array.isArray(raw.pre_context) ? raw.pre_context.map(String) : []
  const post = Array.isArray(raw.post_context) ? raw.post_context.map(String) : []
  const current = text(raw.context_line)
  const context = line !== undefined && current !== undefined
    ? [
        ...pre.map((code, i) => ({ line: line - pre.length + i, code, current: false })),
        { line, code: current, current: true },
        ...post.map((code, i) => ({ line: line + 1 + i, code, current: false })),
      ]
    : undefined
  return {
    function: text(raw.function),
    file: text(raw.filename) ?? text(raw.abs_path) ?? text(raw.module),
    line,
    column: typeof raw.colno === 'number' ? raw.colno : undefined,
    inApp: raw.in_app === true,
    context,
  }
}

/** The exception chain, the raised one first (Sentry lists causes first). */
export function exceptionsOf(payload: Json): ExceptionInfo[] {
  const exception = payload.exception
  const values = isObject(exception) ? exception.values : exception
  if (!Array.isArray(values))
    return []
  return values.filter(isObject).map((e) => {
    const stacktrace = isObject(e.stacktrace) ? e.stacktrace : {}
    const frames = Array.isArray(stacktrace.frames) ? stacktrace.frames.filter(isObject).map(frameOf).reverse() : []
    const mechanism = isObject(e.mechanism) ? e.mechanism : {}
    return {
      type: text(e.type) ?? 'Error',
      value: text(e.value),
      mechanism: text(mechanism.type),
      handled: typeof mechanism.handled === 'boolean' ? mechanism.handled : undefined,
      frames,
    }
  }).reverse()
}

export function tagsOf(payload: Json): [string, string][] {
  const tags = payload.tags
  const entries = Array.isArray(tags) ? tags.filter(Array.isArray) : isObject(tags) ? Object.entries(tags) : []
  return entries.filter(([k, v]) => typeof k === 'string' && v !== null && v !== undefined).map(([k, v]) => [String(k), String(v)])
}

/** Runtime, browser, OS, device: name and version of each context that has them. */
export function contextSummary(payload: Json): { label: string, value: string }[] {
  const contexts = isObject(payload.contexts) ? payload.contexts : {}
  const labels: Record<string, string> = { runtime: 'Runtime', browser: 'Browser', os: 'OS', device: 'Device', app: 'App' }
  return Object.keys(labels).flatMap((key) => {
    const ctx = contexts[key]
    if (!isObject(ctx))
      return []
    const value = [text(ctx.name) ?? text(ctx.model), text(ctx.version) ?? text(ctx.app_version)].filter(Boolean).join(' ')
    return value ? [{ label: labels[key]!, value }] : []
  })
}

export interface Breadcrumb {
  time?: string
  category?: string
  level?: string
  message: string
}

export function breadcrumbsOf(payload: Json): Breadcrumb[] {
  const raw = payload.breadcrumbs
  const values = isObject(raw) ? raw.values : raw
  if (!Array.isArray(values))
    return []
  return values.filter(isObject).map((b) => {
    const data = isObject(b.data) ? b.data : undefined
    const http = data && text(data.url) ? [text(data.method), text(data.url), data.status_code].filter(Boolean).join(' ') : undefined
    const ts = typeof b.timestamp === 'number' ? new Date(b.timestamp * 1000).toISOString() : text(b.timestamp)
    return { time: ts, category: text(b.category) ?? text(b.type), level: text(b.level), message: text(b.message) ?? http ?? '' }
  })
}

export function requestOf(payload: Json): { method?: string, url?: string } | undefined {
  const request = isObject(payload.request) ? payload.request : undefined
  const url = text(request?.url)
  return url ? { method: text(request?.method), url } : undefined
}

export function userOf(payload: Json): string | undefined {
  const user = isObject(payload.user) ? payload.user : undefined
  return user && (text(user.email) ?? text(user.username) ?? text(user.id) ?? text(user.ip_address))
}
