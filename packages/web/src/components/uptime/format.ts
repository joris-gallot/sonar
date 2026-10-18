import type { UptimeState } from '@/composables/useUptime'

export const STATE_DOT: Record<UptimeState, string> = {
  up: 'bg-sonar',
  degraded: 'bg-level-warn',
  down: 'bg-level-error',
  pending: 'bg-muted-foreground/50',
}

export const STATE_LABEL: Record<UptimeState, string> = { up: 'Up', degraded: 'Degraded', down: 'Down', pending: 'Waiting for a first answer' }

// Down first: what needs attention leads the list.
export const STATE_ORDER: Record<UptimeState, number> = { down: 0, degraded: 1, pending: 2, up: 3 }

/** 99.99%, never rounded up to 100% while there was any downtime. */
export function formatUptime(ratio: number | null): string {
  if (ratio === null)
    return '–'
  if (ratio === 1)
    return '100%'
  return `${(Math.floor(ratio * 10_000) / 100).toFixed(2)}%`
}

export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1)
    return `${Math.max(1, Math.round(ms / 1000))} s`
  if (minutes < 60)
    return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48)
    return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`
  return hours % 24 ? `${Math.floor(hours / 24)} d ${hours % 24} h` : `${hours / 24} d`
}

/** "every minute", "every 5 minutes", "every 30 s". */
export function formatInterval(seconds: number): string {
  if (seconds % 3600 === 0)
    return seconds === 3600 ? 'every hour' : `every ${seconds / 3600} hours`
  if (seconds % 60 === 0)
    return seconds === 60 ? 'every minute' : `every ${seconds / 60} minutes`
  return `every ${seconds} s`
}

/** The local calendar day, as the API names days (YYYY-MM-DD). */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
