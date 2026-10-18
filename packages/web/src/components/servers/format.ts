const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

/** 1.2 GB, 340 MB: decimal units, like disk sizes are sold. */
export function formatBytes(bytes: number | null | undefined, digits = 1): string {
  if (bytes === null || bytes === undefined)
    return '–'
  let value = bytes
  let unit = 0
  while (Math.abs(value) >= 1000 && unit < UNITS.length - 1) {
    value /= 1000
    unit++
  }
  return `${value.toFixed(unit === 0 || value >= 100 ? 0 : digits)} ${UNITS[unit]}`
}

export function formatRate(bytesPerSecond: number | null | undefined): string {
  return bytesPerSecond === null || bytesPerSecond === undefined ? '–' : `${formatBytes(bytesPerSecond)}/s`
}

export function formatPercent(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined)
    return '–'
  const percent = ratio * 100
  return `${percent < 10 && percent > 0 ? percent.toFixed(1) : Math.round(percent)}%`
}
