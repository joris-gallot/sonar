import type { LocationQuery, LocationQueryRaw } from 'vue-router'
import type { PresetKey, TimeRange } from '@/lib/time'
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { LEVELS } from '@/lib/levels'
import { DEFAULT_PRESET, PRESETS } from '@/lib/time'

export interface LogFilters {
  range: TimeRange
  services: string[]
  hosts: string[]
  minLevel: number | undefined
  search: string
  requestId: string
}

const list = (value: LocationQuery[string]): string[] => [value ?? []].flat().filter((v): v is string => !!v)
const single = (value: LocationQuery[string]): string => list(value)[0] ?? ''

function parseRange(query: LocationQuery): TimeRange {
  const from = new Date(single(query.from))
  const to = new Date(single(query.to))
  if (!Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime()) && from < to)
    return { from, to }
  const preset = PRESETS.find(p => p.key === single(query.range))
  return { preset: preset?.key ?? DEFAULT_PRESET }
}

function toQuery(filters: LogFilters): LocationQueryRaw {
  const level = LEVELS.find(l => l.value === filters.minLevel)
  return {
    ...('preset' in filters.range
      ? { range: filters.range.preset === DEFAULT_PRESET ? undefined : filters.range.preset }
      : { from: filters.range.from.toISOString(), to: filters.range.to.toISOString() }),
    service: filters.services.length ? filters.services : undefined,
    host: filters.hosts.length ? filters.hosts : undefined,
    level: level?.name,
    q: filters.search || undefined,
    request: filters.requestId || undefined,
  }
}

/** Log filters stored in the URL, so any view can be bookmarked or shared. */
export function useLogFilters() {
  const route = useRoute()
  const router = useRouter()

  const filters = computed<LogFilters>(() => ({
    range: parseRange(route.query),
    services: list(route.query.service),
    hosts: list(route.query.host),
    minLevel: LEVELS.find(l => l.name === single(route.query.level))?.value,
    search: single(route.query.q),
    requestId: single(route.query.request),
  }))

  function update(patch: Partial<LogFilters>): void {
    void router.replace({ query: toQuery({ ...filters.value, ...patch }) })
  }

  function setPreset(preset: PresetKey): void {
    update({ range: { preset } })
  }

  function reset(): void {
    void router.replace({ query: {} })
  }

  const isFiltered = computed(() => {
    const f = filters.value
    return f.services.length > 0 || f.hosts.length > 0 || f.minLevel !== undefined || !!f.search || !!f.requestId
  })

  return { filters, update, setPreset, reset, isFiltered }
}
