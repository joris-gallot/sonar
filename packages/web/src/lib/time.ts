const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export const PRESETS = [
  { key: '15m', label: 'Last 15 minutes', ms: 15 * MINUTE },
  { key: '1h', label: 'Last hour', ms: HOUR },
  { key: '6h', label: 'Last 6 hours', ms: 6 * HOUR },
  { key: '24h', label: 'Last 24 hours', ms: DAY },
  { key: '7d', label: 'Last 7 days', ms: 7 * DAY },
] as const

export type PresetKey = (typeof PRESETS)[number]['key']

export const DEFAULT_PRESET: PresetKey = '1h'

export type TimeRange = { preset: PresetKey } | { from: Date, to: Date }

export function resolveRange(range: TimeRange, now: number): { from: Date, to: Date } {
  if ('preset' in range) {
    const preset = PRESETS.find(p => p.key === range.preset)!
    return { from: new Date(now - preset.ms), to: new Date(now) }
  }
  return range
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, hour12: false })
const dayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const shortFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const clockFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })

export const formatTime = (date: Date): string => timeFormat.format(date)
export const formatDay = (date: Date): string => dayFormat.format(date)
export const formatShort = (date: Date): string => shortFormat.format(date)

/** Axis label: clock time, or the date when buckets span days. */
export function formatTick(date: Date, spanMs: number): string {
  return spanMs > 2 * DAY ? shortFormat.format(date) : clockFormat.format(date)
}

/** Value for <input type="datetime-local"> in local time. */
export function toLocalInput(date: Date): string {
  const offset = date.getTimezoneOffset() * MINUTE
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}
