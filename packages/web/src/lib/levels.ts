export interface Level {
  value: number
  name: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal'
}

// pino's numeric scale, as stored by the server.
export const LEVELS: Level[] = [
  { value: 10, name: 'trace' },
  { value: 20, name: 'debug' },
  { value: 30, name: 'info' },
  { value: 40, name: 'warn' },
  { value: 50, name: 'error' },
  { value: 60, name: 'fatal' },
]

/** Closest known level at or below the value (custom levels like 35 read as info). */
export function levelOf(value: number): Level {
  return LEVELS.findLast(level => level.value <= value) ?? LEVELS[0]!
}

// Full class names so Tailwind picks them up. Info stays neutral: it's the bulk of the traffic,
// and color is kept for what needs attention.
export const LEVEL_TEXT: Record<Level['name'], string> = {
  trace: 'text-level-trace',
  debug: 'text-level-debug',
  info: 'text-muted-foreground',
  warn: 'text-level-warn',
  error: 'text-level-error',
  fatal: 'text-level-fatal',
}

export const LEVEL_BG: Record<Level['name'], string> = {
  trace: 'bg-level-trace',
  debug: 'bg-level-debug',
  info: 'bg-muted-foreground',
  warn: 'bg-level-warn',
  error: 'bg-level-error',
  fatal: 'bg-level-fatal',
}

export const LEVEL_BAR: Record<Level['name'], string> = {
  trace: 'bg-foreground/10',
  debug: 'bg-foreground/15',
  info: 'bg-foreground/20',
  warn: 'bg-level-warn',
  error: 'bg-level-error',
  fatal: 'bg-level-fatal',
}
