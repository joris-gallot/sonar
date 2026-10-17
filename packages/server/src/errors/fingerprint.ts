import { createHash } from 'node:crypto'

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined

// Varying parts of a message (ids, numbers, hashes) replaced so the same error groups together.
const VARIABLE_PARTS: [RegExp, string][] = [
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>'],
  [/\b[0-9a-f]{16,}\b/gi, '<hex>'],
  [/\b\d+(?:\.\d+)?\b/g, '<n>'],
  [/'[^']*'|"[^"]*"/g, '<str>'],
]

function normalizeText(value: string): string {
  return VARIABLE_PARTS.reduce((s, [pattern, token]) => s.replace(pattern, token), value.trim())
}

/** A frame's identity across releases: no line numbers, no query strings, no content hashes in bundle names. */
function frameKey(frame: Json): string | undefined {
  const fn = text(frame.function)
  const place = text(frame.module) ?? text(frame.filename) ?? text(frame.abs_path)
  if (!fn && !place)
    return undefined
  const file = place
    ?.replace(/[?#].*$/, '')
    .replace(/^[a-z]+:\/\/[^/]+/i, '')
    // index-B5xweun_.js, chunk.3f2a9c1d.js
    .replace(/[-.][\w$]{8,}(?=\.\w+$)/, '')
  return `${fn ?? '?'}@${file ?? '?'}`
}

function exceptions(event: Json): Json[] {
  const exception = event.exception
  const values = isObject(exception) ? exception.values : exception
  return Array.isArray(values) ? values.filter(isObject) : []
}

function frames(exception: Json): Json[] {
  const stacktrace = exception.stacktrace
  return isObject(stacktrace) && Array.isArray(stacktrace.frames) ? stacktrace.frames.filter(isObject) : []
}

/** What identifies the error without SDK-specified fingerprint: the raised exception type and where it was raised. */
function defaultParts(event: Json): string[] {
  const main = exceptions(event).at(-1)
  if (main) {
    const all = frames(main)
    const inApp = all.filter(f => f.in_app === true)
    const keys = (inApp.length ? inApp : all).map(frameKey).filter((k): k is string => !!k)
    // Without a stack, the message is all there is to tell errors apart.
    return keys.length
      ? [text(main.type) ?? 'Error', ...keys]
      : [text(main.type) ?? 'Error', normalizeText(text(main.value) ?? '')]
  }
  const logentry = isObject(event.logentry) ? event.logentry : undefined
  const message = event.message
  // The unformatted template groups "user 12 not found" with "user 13 not found".
  const template = text(logentry?.message) ?? (isObject(message) ? text(message.message) ?? text(message.formatted) : text(message))
  return ['message', normalizeText(template ?? '')]
}

/**
 * Groups events into issues. An SDK can set `fingerprint` (an array, where `{{ default }}` stands for
 * the default grouping); otherwise: exception type + in-app frames, or the normalized message.
 */
export function eventFingerprint(event: Json): string {
  const custom = Array.isArray(event.fingerprint) ? event.fingerprint.filter(v => typeof v === 'string' || typeof v === 'number').map(String) : []
  const parts = custom.length
    ? custom.flatMap(part => part === '{{ default }}' || part === '{{default}}' ? defaultParts(event) : [part])
    : defaultParts(event)
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 32)
}
