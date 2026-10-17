import type { Buffer } from 'node:buffer'

export interface EnvelopeItem {
  type: string
  payload: Buffer
}

export interface Envelope {
  headers: Record<string, unknown>
  items: EnvelopeItem[]
}

export class EnvelopeError extends Error {}

const NEWLINE = 0x0A

function readLine(body: Buffer, offset: number): { line: Buffer, next: number } {
  const end = body.indexOf(NEWLINE, offset)
  return end === -1 ? { line: body.subarray(offset), next: body.length } : { line: body.subarray(offset, end), next: end + 1 }
}

function parseHeader(line: Buffer, what: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(line.toString('utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed as Record<string, unknown>
  }
  catch {}
  throw new EnvelopeError(`invalid ${what} header`)
}

/**
 * Sentry envelope: a JSON header line, then items, each a JSON header line and a payload of `length`
 * bytes, or up to the next newline when the header has no length.
 * https://develop.sentry.dev/sdk/data-model/envelopes/
 */
export function parseEnvelope(body: Buffer): Envelope {
  const first = readLine(body, 0)
  const headers = parseHeader(first.line, 'envelope')
  const items: EnvelopeItem[] = []
  let offset = first.next

  while (offset < body.length) {
    const header = readLine(body, offset)
    offset = header.next
    // Tolerate blank lines between items and a trailing newline.
    if (header.line.length === 0)
      continue
    const itemHeaders = parseHeader(header.line, 'item')
    if (typeof itemHeaders.type !== 'string')
      throw new EnvelopeError('item without a type')

    let payload: Buffer
    if (typeof itemHeaders.length === 'number') {
      const end = offset + itemHeaders.length
      if (end > body.length)
        throw new EnvelopeError('item shorter than its length')
      payload = body.subarray(offset, end)
      offset = end
      if (offset < body.length && body[offset] === NEWLINE)
        offset++
    }
    else {
      const line = readLine(body, offset)
      payload = line.line
      offset = line.next
    }
    items.push({ type: itemHeaders.type, payload })
  }
  return { headers, items }
}
