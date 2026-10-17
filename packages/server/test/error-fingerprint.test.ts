import { describe, expect, it } from 'vitest'
import { eventFingerprint } from '../src/errors/fingerprint.ts'

function exception(type: string, value: string, frames: object[]) {
  return { exception: { values: [{ type, value, stacktrace: { frames } }] } }
}

function frames(line: number, bundle = 'index-B5xweun_.js') {
  return [
    { function: 'dispatch', filename: 'node_modules/hono/dist/compose.js', lineno: 22, in_app: false },
    { function: 'getPull', filename: `https://reviu.dev/assets/${bundle}?v=1`, lineno: line, in_app: true },
  ]
}

describe('eventFingerprint', () => {
  it('groups the same exception at the same place across releases and values', () => {
    const a = exception('TypeError', 'Cannot read properties of undefined (reading \'sha\')', frames(42))
    const b = exception('TypeError', 'Cannot read properties of undefined (reading \'head\')', frames(57, 'index-Xy9_ab12.js'))
    expect(eventFingerprint(a)).toBe(eventFingerprint(b))
  })

  it('separates other exception types and other in-app code paths', () => {
    const base = eventFingerprint(exception('TypeError', 'x', frames(42)))
    expect(eventFingerprint(exception('RangeError', 'x', frames(42)))).not.toBe(base)
    expect(eventFingerprint(exception('TypeError', 'x', [{ function: 'renderDiff', filename: 'src/diff.ts', in_app: true }]))).not.toBe(base)
  })

  it('falls back to the normalized value without a stack, and to the message template', () => {
    expect(eventFingerprint(exception('Error', 'user 12 not found', []))).toBe(eventFingerprint(exception('Error', 'user 13 not found', [])))
    expect(eventFingerprint(exception('Error', 'user 12 not found', []))).not.toBe(eventFingerprint(exception('Error', 'quota exceeded', [])))
    expect(eventFingerprint({ logentry: { message: 'payment %s failed', formatted: 'payment 1 failed' } }))
      .toBe(eventFingerprint({ logentry: { message: 'payment %s failed', formatted: 'payment 2 failed' } }))
    expect(eventFingerprint({ message: 'job 7f3a9c1d2e4b5a6f failed after 3 tries' })).toBe(eventFingerprint({ message: 'job 0a1b2c3d4e5f6a7b failed after 5 tries' }))
  })

  it('honours SDK fingerprints, including {{ default }}', () => {
    const a = { ...exception('TypeError', 'x', frames(42)), fingerprint: ['github-rate-limit'] }
    const b = { ...exception('RangeError', 'y', []), fingerprint: ['github-rate-limit'] }
    expect(eventFingerprint(a)).toBe(eventFingerprint(b))
    const split = { ...exception('TypeError', 'x', frames(42)), fingerprint: ['{{ default }}', 'tenant-a'] }
    expect(eventFingerprint(split)).not.toBe(eventFingerprint(exception('TypeError', 'x', frames(42))))
  })
})
