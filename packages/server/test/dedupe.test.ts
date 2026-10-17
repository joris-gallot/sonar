import { describe, expect, it } from 'vitest'
import { createRecentKeys, vectorEventKey } from '../src/logs/dedupe.ts'

describe('createRecentKeys', () => {
  it('remembers keys and forgets the oldest beyond capacity', () => {
    const keys = createRecentKeys(2)
    keys.add('a')
    expect(keys.has('a')).toBe(true)
    keys.add('b')
    keys.add('c')
    expect(keys.has('a')).toBe(false)
    expect(keys.has('b')).toBe(true)
    expect(keys.has('c')).toBe(true)
  })
})

describe('vectorEventKey', () => {
  const event = { container_id: 'abc', timestamp: '2026-10-16T21:19:57.503514446Z', stream: 'stdout', message: 'line two' }

  it('is the same for a re-sent event and differs when any part changes', () => {
    expect(vectorEventKey({ ...event, host: 'other' })).toBe(vectorEventKey(event))
    expect(vectorEventKey({ ...event, timestamp: '2026-10-16T21:19:57.503514447Z' })).not.toBe(vectorEventKey(event))
    expect(vectorEventKey({ ...event, stream: 'stderr' })).not.toBe(vectorEventKey(event))
  })

  it('is undefined for events without container identity', () => {
    expect(vectorEventKey({ message: 'x' })).toBeUndefined()
    expect(vectorEventKey(null)).toBeUndefined()
  })
})
