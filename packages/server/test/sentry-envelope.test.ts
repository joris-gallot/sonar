import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import { parseEnvelope } from '../src/errors/envelope.ts'
import { normalizeEvent } from '../src/errors/normalize.ts'

const receivedAt = new Date('2026-10-17T12:00:00Z')

describe('parseEnvelope', () => {
  it('reads items with and without a length, including payloads holding newlines', () => {
    const attachment = 'line one\nline two'
    const body = Buffer.from([
      '{"event_id":"9ec79c33ec9942ab8353589fcb2e04dc","dsn":"https://key@sonar.test/1"}',
      `{"type":"attachment","length":${Buffer.byteLength(attachment)}}`,
      attachment,
      '{"type":"event"}',
      '{"message":"hello"}',
      '',
    ].join('\n'))

    const envelope = parseEnvelope(body)
    expect(envelope.headers.event_id).toBe('9ec79c33ec9942ab8353589fcb2e04dc')
    expect(envelope.items.map(i => [i.type, i.payload.toString()])).toEqual([['attachment', attachment], ['event', '{"message":"hello"}']])
  })

  it('counts lengths in bytes, not characters', () => {
    const payload = '{"message":"café ☕"}'
    const envelope = parseEnvelope(Buffer.from(`{}\n{"type":"event","length":${Buffer.byteLength(payload)}}\n${payload}`))
    expect(envelope.items[0]!.payload.toString()).toBe(payload)
  })

  it('rejects malformed envelopes', () => {
    expect(() => parseEnvelope(Buffer.from('not json'))).toThrow('invalid envelope header')
    expect(() => parseEnvelope(Buffer.from('{}\n{"type":"event","length":100}\n{}'))).toThrow('shorter than its length')
    expect(() => parseEnvelope(Buffer.from('{}\n{"length":2}\n{}'))).toThrow('without a type')
  })
})

describe('normalizeEvent', () => {
  const exceptionEvent = {
    event_id: '9EC79C33-EC99-42AB-8353-589FCB2E04DC',
    timestamp: 1792231200.5,
    level: 'error',
    platform: 'node',
    release: 'reviu-backend@1.3.0',
    environment: 'production',
    transaction: 'GET /api/pulls/:id',
    tags: [['requestId', 'req-1'], ['region', 'eu']],
    contexts: { trace: { trace_id: 'abc123' } },
    exception: {
      values: [
        { type: 'Error', value: 'socket hang up' },
        {
          type: 'TypeError',
          value: 'Cannot read properties of undefined (reading \'sha\')',
          stacktrace: {
            frames: [
              { filename: 'node_modules/hono/dist/compose.js', function: 'dispatch', lineno: 22, in_app: false },
              { filename: 'src/routes/pulls.ts', module: 'routes.pulls', function: 'getPull', lineno: 42, in_app: true },
              { filename: 'node:internal/process', function: 'processTicks', lineno: 1, in_app: false },
            ],
          },
        },
      ],
    },
  }

  it('titles an exception event after the raised exception and finds the in-app culprit', () => {
    expect(normalizeEvent(exceptionEvent, 1, undefined, receivedAt)).toMatchObject({
      eventId: '9ec79c33ec9942ab8353589fcb2e04dc',
      ts: new Date(1792231200500),
      level: 'error',
      title: 'TypeError: Cannot read properties of undefined (reading \'sha\')',
      culprit: 'getPull (routes.pulls:42)',
      release: 'reviu-backend@1.3.0',
      environment: 'production',
      transaction: 'GET /api/pulls/:id',
      requestId: 'req-1',
      traceId: 'abc123',
      tags: { requestId: 'req-1', region: 'eu' },
    })
  })

  it('leaves out the placeholder names SDKs give anonymous functions', () => {
    const anonymous = { exception: { values: [{ type: 'Error', value: 'x', stacktrace: { frames: [{ function: '?', filename: '/app/[eval1]', lineno: 5, in_app: true }] } }] } }
    expect(normalizeEvent(anonymous, 1, 'abc', receivedAt)?.culprit).toBe('/app/[eval1]:5')
  })

  it('handles message events, missing fields and odd values', () => {
    const row = normalizeEvent({ message: { formatted: 'Payment\nfailed' }, level: 'WARNING', timestamp: '2099-01-01T00:00:00Z' }, 1, 'abc', receivedAt)
    expect(row).toMatchObject({ eventId: 'abc', title: 'Payment failed', level: 'warning', ts: receivedAt, culprit: null, tags: {} })
    expect(normalizeEvent({ logentry: { message: 'from logentry' }, level: 'nonsense' }, 1, 'abc', receivedAt)).toMatchObject({ title: 'from logentry', level: 'error' })
    expect(normalizeEvent({ message: 'no id' }, 1, undefined, receivedAt)).toBeNull()
  })
})
