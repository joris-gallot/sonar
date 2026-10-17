import type { AlertRule, NewAlertEvent } from '../src/alerts/engine.ts'
import type { LogEntry } from '../src/logs/store.ts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAlertEngine } from '../src/alerts/engine.ts'
import { explorerUrl } from '../src/alerts/messages.ts'
import { LOG_LEVELS } from '../src/logs/store.ts'

const MINUTE = 60_000
let clock: number
let events: NewAlertEvent[]
let messages: string[]
let rules: AlertRule[]

function rule(overrides: Partial<AlertRule>): AlertRule {
  return {
    id: 'r1',
    name: 'Errors on reviu',
    enabled: true,
    kind: 'threshold',
    filters: { services: ['reviu-backend'], minLevel: LOG_LEVELS.error },
    threshold: 3,
    windowMinutes: 5,
    cooldownMinutes: 30,
    lastFiredAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  }
}

let nextId = 1
function log(overrides: Partial<LogEntry> = {}): LogEntry {
  return { id: nextId++, ts: new Date(clock), receivedAt: new Date(clock), host: 'apps', service: 'reviu-backend', level: LOG_LEVELS.error, msg: 'boom', requestId: null, attrs: {}, ...overrides }
}

function engine(count = 3) {
  return createAlertEngine({
    loadRules: async () => rules,
    countLogs: async () => count,
    notify: async (html) => {
      messages.push(html)
      return { ok: true }
    },
    recordEvent: async (event) => {
      events.push(event)
    },
    markFired: async () => {},
    onError: (err) => {
      throw err
    },
    baseUrl: 'http://sonar.test',
    now: () => clock,
  })
}

beforeEach(() => {
  clock = Date.parse('2026-10-17T10:00:00Z')
  events = []
  messages = []
})

describe('threshold rules', () => {
  it('fires once the threshold is reached within the window, with the most severe sample', async () => {
    rules = [rule({})]
    const alerts = engine()
    await alerts.reload()

    alerts.handle([log({ msg: 'first' }), log({ service: 'kinora-server' })])
    clock += MINUTE
    alerts.handle([log({ msg: 'fatal one', level: LOG_LEVELS.fatal }), log({ level: LOG_LEVELS.info })])
    expect(events).toHaveLength(0)

    alerts.handle([log({ msg: 'third' })])
    await vi.waitFor(() => expect(events).toHaveLength(1))
    expect(events[0]).toMatchObject({ kind: 'threshold', ruleName: 'Errors on reviu', delivered: true, sample: { msg: 'fatal one' } })
    expect(messages[0]).toContain('3 matching logs in the last 5 min')
    expect(messages[0]).toContain('href="http://sonar.test/?from=')
  })

  it('forgets matches older than the window', async () => {
    rules = [rule({})]
    const alerts = engine()
    await alerts.reload()

    alerts.handle([log(), log()])
    clock += 6 * MINUTE
    alerts.handle([log()])
    await Promise.resolve()
    expect(events).toHaveLength(0)
  })

  it('stays quiet during the cooldown, then fires again', async () => {
    rules = [rule({ threshold: 1, cooldownMinutes: 30 })]
    const alerts = engine(1)
    await alerts.reload()

    alerts.handle([log()])
    await vi.waitFor(() => expect(events).toHaveLength(1))
    clock += 10 * MINUTE
    alerts.handle([log()])
    await Promise.resolve()
    expect(events).toHaveLength(1)

    clock += 25 * MINUTE
    alerts.handle([log()])
    await vi.waitFor(() => expect(events).toHaveLength(2))
  })

  it('ignores disabled rules', async () => {
    rules = [rule({ threshold: 1, enabled: false })]
    const alerts = engine()
    await alerts.reload()
    alerts.handle([log()])
    await Promise.resolve()
    expect(events).toHaveLength(0)
  })

  it('records undelivered notifications with the reason', async () => {
    rules = [rule({ threshold: 1 })]
    const alerts = createAlertEngine({
      loadRules: async () => rules,
      countLogs: async () => 1,
      notify: async () => ({ ok: false, error: 'Telegram is not configured' }),
      recordEvent: async (event) => {
        events.push(event)
      },
      markFired: async () => {},
      onError: () => {},
      baseUrl: 'http://sonar.test',
      now: () => clock,
    })
    await alerts.reload()
    alerts.handle([log()])
    await vi.waitFor(() => expect(events[0]).toMatchObject({ delivered: false, error: 'Telegram is not configured' }))
  })
})

describe('silence rules', () => {
  const silence = () => rule({ id: 's1', name: 'reviu is silent', kind: 'silence', filters: { services: ['reviu-backend'] }, windowMinutes: 10 })

  it('fires once after the window without logs, then reports the recovery', async () => {
    rules = [silence()]
    const alerts = engine()
    await alerts.reload()

    clock += 9 * MINUTE
    await alerts.checkSilences()
    expect(events).toHaveLength(0)

    clock += 2 * MINUTE
    await alerts.checkSilences()
    await alerts.checkSilences()
    expect(events.map(e => e.kind)).toEqual(['silence'])
    expect(messages[0]).toContain('No logs from <b>reviu-backend</b> for 10 min')

    alerts.handle([log({ level: LOG_LEVELS.info })])
    await vi.waitFor(() => expect(events.map(e => e.kind)).toEqual(['silence', 'recovery']))
  })

  it('is kept quiet by matching logs', async () => {
    rules = [silence()]
    const alerts = engine()
    await alerts.reload()

    for (let i = 0; i < 3; i++) {
      clock += 6 * MINUTE
      alerts.handle([log({ level: LOG_LEVELS.info })])
      await alerts.checkSilences()
    }
    expect(events).toHaveLength(0)
  })
})

describe('explorerUrl', () => {
  it('maps rule filters to the explorer query', () => {
    const url = new URL(explorerUrl('http://sonar.test/', { services: ['a', 'b'], minLevel: 40, search: 'timeout' }, new Date(0), new Date(1000)))
    expect(url.searchParams.getAll('service')).toEqual(['a', 'b'])
    expect(url.searchParams.get('level')).toBe('warn')
    expect(url.searchParams.get('q')).toBe('timeout')
    expect(url.searchParams.get('to')).toBe('1970-01-01T00:00:01.000Z')
  })
})
