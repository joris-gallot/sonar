import { describe, expect, it } from 'vitest'
import { parseBatch } from '../src/ingest/vector.ts'
import { normalizeVectorEvent } from '../src/logs/normalize.ts'
import { LOG_LEVELS } from '../src/logs/store.ts'

const receivedAt = new Date('2026-10-16T12:00:00Z')

function event(message: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    message,
    timestamp: '2026-10-16T11:59:59.500Z',
    container_name: '/reviu-backend.1.abc',
    image: 'registry/reviu-backend:latest',
    stream: 'stdout',
    host: 'ignored-hostname',
    label: { 'com.docker.swarm.service.name': 'reviu-backend-x7f3k2' },
    ...overrides,
  }
}

const normalize = (raw: unknown) => normalizeVectorEvent(raw, 'apps', receivedAt)

describe('normalizeVectorEvent', () => {
  it('maps a pino JSON line to columns and keeps the other fields as attrs', () => {
    const line = JSON.stringify({ level: 50, time: Date.parse('2026-10-16T11:59:58Z'), pid: 1, hostname: 'c1', reqId: 'req-1', msg: 'boom', userId: 'u1', err: { type: 'Error' } })

    expect(normalize(event(line))).toEqual({
      ts: new Date('2026-10-16T11:59:58Z'),
      host: 'apps',
      service: 'reviu-backend-x7f3k2',
      level: LOG_LEVELS.error,
      msg: 'boom',
      requestId: 'req-1',
      attrs: {
        userId: 'u1',
        err: { type: 'Error' },
        docker: { container: 'reviu-backend.1.abc', image: 'registry/reviu-backend:latest', stream: 'stdout' },
      },
    })
  })

  it('accepts string levels and `message` from non-pino JSON loggers', () => {
    const result = normalize(event(JSON.stringify({ level: 'WARNING', message: 'slow query', request_id: 42 })))
    expect(result).toMatchObject({ level: LOG_LEVELS.warn, msg: 'slow query', requestId: '42' })
  })

  it('keeps plain-text lines whole and detects their level', () => {
    expect(normalize(event('2026/10/16 [error] 12#12: upstream timed out'))).toMatchObject({ level: LOG_LEVELS.error, msg: '2026/10/16 [error] 12#12: upstream timed out' })
    expect(normalize(event('time=x level=warn msg=retrying'))).toMatchObject({ level: LOG_LEVELS.warn })
    expect(normalize(event('FATAL: database system is shut down'))).toMatchObject({ level: LOG_LEVELS.fatal })
    expect(normalize(event('GET /info 200 in 3ms'))).toMatchObject({ level: LOG_LEVELS.info })
    expect(normalize(event('no error here, just info'))).toMatchObject({ level: LOG_LEVELS.info })
  })

  it('uses the Vector timestamp for plain-text lines', () => {
    expect(normalize(event('started'))?.ts).toEqual(new Date('2026-10-16T11:59:59.500Z'))
  })

  it('resolves the service from the sonar label, swarm, compose, then container name', () => {
    expect(normalize(event('x', { label: { 'sonar.service': 'reviu-api', 'com.docker.swarm.service.name': 'svc' } }))?.service).toBe('reviu-api')
    expect(normalize(event('x', { label: { 'com.docker.compose.project': 'umami', 'com.docker.compose.service': 'db' } }))?.service).toBe('umami-db')
    expect(normalize(event('x', { label: {} }))?.service).toBe('reviu-backend.1.abc')
    expect(normalize({ message: 'x' })?.service).toBe('unknown')
  })

  it('falls back to the reception time for timestamps outside the accepted window', () => {
    const old = normalize(event(JSON.stringify({ msg: 'replayed', time: '2026-10-10T00:00:00Z' })))
    expect(old?.ts).toEqual(receivedAt)
    expect(old?.attrs.originalTimestamp).toBe('2026-10-10T00:00:00.000Z')

    expect(normalize(event('ahead', { timestamp: '2026-10-16T13:00:00Z' }))?.ts).toEqual(receivedAt)
    expect(normalize(event('yesterday', { timestamp: '2026-10-15T00:00:01Z' }))?.ts).toEqual(new Date('2026-10-15T00:00:01Z'))
  })

  it('drops invalid events and empty lines', () => {
    expect(normalize({ foo: 'bar' })).toBeNull()
    expect(normalize('not an object')).toBeNull()
    expect(normalize(event('   '))).toBeNull()
  })

  it('truncates very long messages', () => {
    expect(normalize(event('a'.repeat(100_000)))?.msg).toHaveLength(64 * 1024 + 1)
  })
})

describe('parseBatch', () => {
  it('parses JSON arrays and newline-delimited JSON', () => {
    expect(parseBatch('[{"a":1},{"a":2}]')).toEqual([{ a: 1 }, { a: 2 }])
    expect(parseBatch('{"a":1}\n\n{"a":2}\n')).toEqual([{ a: 1 }, { a: 2 }])
    expect(parseBatch('  ')).toEqual([])
  })

  it('throws on malformed input', () => {
    expect(() => parseBatch('{"a":')).toThrow(SyntaxError)
  })
})
