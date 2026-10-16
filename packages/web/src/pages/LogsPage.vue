<script setup lang="ts">
import { ArrowUp, LogOut, Moon, RefreshCw, Search, Sun, X } from '@lucide/vue'
import { onKeyStroke, useDark, useDebounceFn, useIntersectionObserver, usePreferredReducedMotion, useToggle, useWindowScroll } from '@vueuse/core'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import EchoStrip from '@/components/logs/EchoStrip.vue'
import FacetSelect from '@/components/logs/FacetSelect.vue'
import LogRow from '@/components/logs/LogRow.vue'
import TimeRangePicker from '@/components/logs/TimeRangePicker.vue'
import SonarMark from '@/components/SonarMark.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useLogData } from '@/composables/useLogData'
import { useLogFilters } from '@/composables/useLogFilters'
import { useLogTail } from '@/composables/useLogTail'
import { signOut } from '@/lib/auth'
import { plural } from '@/lib/format'
import { LEVEL_BG, LEVELS } from '@/lib/levels'

const DAY_MS = 24 * 60 * 60 * 1000
// Below this scroll offset the reader is "at the top" and simply sees new live rows appear.
const TOP_THRESHOLD_PX = 40
const LEVEL_CHOICES = LEVELS.filter(l => l.value >= 20 && l.value <= 50)

const { filters, update, setPreset, reset, isFiltered } = useLogFilters()
const { range, logs, entries, total, chronological, histogram, facets, refresh: refreshData } = useLogData(filters)

const live = ref(false)
// A single request is over once logged, and live rows only make sense on a sliding range.
const canGoLive = computed(() => 'preset' in filters.value.range && !filters.value.requestId)
watch(canGoLive, (allowed) => {
  if (!allowed)
    live.value = false
})
const tail = useLogTail(filters, live)

// The refreshed page includes what was streamed so far.
function refresh(): void {
  tail.clear()
  refreshData()
}

const streamedIds = computed(() => new Set(tail.entries.value.map(e => e.id)))
const rows = computed(() => [...tail.entries.value, ...entries.value.filter(e => !streamedIds.value.has(e.id))])

const { y: scrollY } = useWindowScroll()
const reducedMotion = usePreferredReducedMotion()
const unseen = ref(0)

// Keep what the reader is looking at in place when rows are prepended above it.
watch(() => tail.entries.value, (next, previous) => {
  const added = next.length - previous.length
  if (added <= 0 || scrollY.value < TOP_THRESHOLD_PX)
    return
  const before = document.documentElement.scrollHeight
  unseen.value += added
  void nextTick(() => window.scrollBy(0, document.documentElement.scrollHeight - before))
}, { flush: 'pre' })

watch(scrollY, (y) => {
  if (y < TOP_THRESHOLD_PX)
    unseen.value = 0
})
watch(live, () => {
  unseen.value = 0
})

function backToTop(): void {
  window.scrollTo({ top: 0, behavior: reducedMotion.value === 'reduce' ? 'auto' : 'smooth' })
}

async function leave(): Promise<void> {
  await signOut()
  window.location.assign('/sign-in')
}

const isDark = useDark()
const toggleDark = useToggle(isDark)

const search = ref(filters.value.search)
const commitSearch = useDebounceFn((value: string) => update({ search: value.trim() }), 300)
watch(search, value => commitSearch(value))
watch(() => filters.value.search, (value) => {
  if (value !== search.value.trim())
    search.value = value
})

const searchInput = useTemplateRef<{ $el: HTMLInputElement }>('searchInput')
onKeyStroke('/', (event) => {
  const target = event.target as HTMLElement
  if (target.closest('input, textarea, [contenteditable]'))
    return
  event.preventDefault()
  searchInput.value?.$el.focus()
})

const minLevel = computed({
  get: () => String(filters.value.minLevel ?? 'all'),
  set: value => update({ minLevel: value === 'all' || !value ? undefined : Number(value) }),
})

const services = computed({
  get: () => filters.value.services,
  set: value => update({ services: value }),
})

const hosts = computed({
  get: () => filters.value.hosts,
  set: value => update({ hosts: value }),
})

const showDay = computed(() => range.value.to.getTime() - range.value.from.getTime() > DAY_MS)

const sentinel = useTemplateRef<HTMLElement>('sentinel')
useIntersectionObserver(sentinel, ([entry]) => {
  if (entry?.isIntersecting && logs.hasNextPage.value && !logs.isFetchingNextPage.value)
    void logs.fetchNextPage()
}, { rootMargin: '600px' })

const loading = computed(() => logs.isPending.value)
const refreshing = computed(() => logs.isFetching.value && !logs.isFetchingNextPage.value && !loading.value)
</script>

<template>
  <div class="flex min-h-svh flex-col">
    <header class="z-10 sm:sticky sm:top-0 border-b bg-background">
      <div class="flex items-center gap-3 px-4 pt-3 sm:px-6">
        <div class="flex items-center gap-2 text-sonar">
          <SonarMark class="size-5" />
          <span class="text-[15px] font-semibold tracking-tight text-foreground">sonar</span>
        </div>
        <nav class="ml-4 text-sm font-medium">
          Logs
        </nav>
        <div class="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon" class="size-8" :aria-label="isDark ? 'Use light theme' : 'Use dark theme'" @click="toggleDark()">
            <Sun v-if="isDark" class="size-4" />
            <Moon v-else class="size-4" />
          </Button>
          <Button variant="ghost" size="icon" class="size-8" aria-label="Sign out" title="Sign out" @click="leave">
            <LogOut class="size-4" />
          </Button>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2 px-4 pt-3 sm:px-6">
        <div class="relative min-w-60 flex-1">
          <Search class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input ref="searchInput" v-model="search" type="search" placeholder="Search messages (press / to focus)" class="h-8 pl-8 font-mono text-[13px]" aria-label="Search messages" />
        </div>
        <FacetSelect v-model="services" label="services" :options="facets.data.value?.services ?? []" />
        <FacetSelect v-model="hosts" label="hosts" :options="facets.data.value?.hosts ?? []" />
        <ToggleGroup v-model="minLevel" type="single" variant="outline" size="sm" aria-label="Minimum level">
          <ToggleGroupItem value="all" class="px-2.5 text-xs">
            All
          </ToggleGroupItem>
          <ToggleGroupItem v-for="level in LEVEL_CHOICES" :key="level.value" :value="String(level.value)" class="gap-1.5 px-2.5 text-xs capitalize" :aria-label="`${level.name} and above`">
            <span class="size-1.5 rounded-full" :class="LEVEL_BG[level.name]" />
            {{ level.name }}
          </ToggleGroupItem>
        </ToggleGroup>
        <TimeRangePicker :range="filters.range" :resolved="range" @preset="setPreset" @custom="update({ range: $event })" />
        <Button
          variant="outline"
          size="sm"
          class="gap-2"
          :class="live && 'border-sonar/60 text-foreground'"
          :disabled="!canGoLive"
          :aria-pressed="live"
          :title="canGoLive ? 'Stream new logs as they arrive' : filters.requestId ? 'Live is off while showing a single request' : 'Live works with the relative ranges (last 15 minutes, last hour…)'"
          @click="live = !live"
        >
          <span class="relative flex size-2">
            <span v-if="tail.status.value === 'live'" class="absolute inline-flex size-full rounded-full bg-sonar opacity-60 motion-safe:animate-ping" />
            <span class="relative inline-flex size-2 rounded-full" :class="live ? 'bg-sonar' : 'bg-muted-foreground/50'" />
          </span>
          Live
        </Button>
        <Button variant="outline" size="icon" class="size-8" aria-label="Refresh" @click="refresh">
          <RefreshCw class="size-3.5" :class="refreshing && 'animate-spin'" />
        </Button>
      </div>

      <div v-if="filters.requestId || isFiltered" class="flex flex-wrap items-center gap-2 px-4 pt-2 text-xs sm:px-6">
        <span v-if="filters.requestId" class="inline-flex items-center gap-1 rounded-md bg-sonar/10 py-0.5 pr-1 pl-2 font-mono text-foreground">
          request {{ filters.requestId }}
          <button type="button" class="rounded p-0.5 hover:bg-sonar/20" aria-label="Stop filtering by request" @click="update({ requestId: '' })">
            <X class="size-3" />
          </button>
        </span>
        <button v-if="isFiltered" type="button" class="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" @click="reset">
          Clear all filters
        </button>
      </div>

      <div class="px-4 pt-3 pb-2 sm:px-6">
        <EchoStrip :histogram="histogram.data.value" :range="range" @zoom="update({ range: $event })" />
      </div>
    </header>

    <main class="flex-1">
      <p v-if="logs.isError.value" class="px-6 py-10 text-sm">
        Logs couldn't be loaded: {{ logs.error.value?.message }}.
        <button type="button" class="font-medium underline underline-offset-2" @click="logs.refetch()">
          Try again
        </button>
      </p>

      <p v-else-if="loading" class="px-6 py-10 text-sm text-muted-foreground">
        Loading logs…
      </p>

      <div v-else-if="rows.length === 0 && !live" class="px-6 py-16 text-sm">
        <p class="font-medium">
          No logs match.
        </p>
        <p class="mt-1 text-muted-foreground">
          Widen the time range<template v-if="isFiltered">
            or clear the filters
          </template>.
        </p>
        <div class="mt-4 flex gap-2">
          <Button size="sm" variant="outline" @click="setPreset('24h')">
            Show last 24 hours
          </Button>
          <Button v-if="isFiltered" size="sm" variant="ghost" @click="reset">
            Clear all filters
          </Button>
        </div>
      </div>

      <template v-else>
        <p class="flex gap-3 px-4 py-2 text-xs text-muted-foreground tabular-nums sm:px-6">
          <span>{{ plural(total, 'log') }}, {{ chronological ? 'oldest first' : 'newest first' }}</span>
          <span v-if="tail.status.value === 'connecting'">Connecting to live tail…</span>
          <span v-else-if="tail.status.value === 'live'" class="text-sonar">
            Following new logs<template v-if="tail.entries.value.length">, {{ tail.entries.value.length.toLocaleString() }} so far</template>
          </span>
          <span v-else-if="tail.status.value === 'reconnecting'" class="text-level-warn">Live tail lost the connection, retrying…</span>
        </p>
        <ul :class="refreshing && 'opacity-60 transition-opacity'">
          <LogRow
            v-for="entry in rows"
            :key="entry.id"
            :entry="entry"
            :show-day="showDay"
            :class="streamedIds.has(entry.id) && 'motion-safe:animate-echo-in'"
            @filter-request="update({ requestId: $event })"
            @filter-service="update({ services: [$event] })"
          />
        </ul>
        <div ref="sentinel" class="px-6 py-6 text-center text-xs text-muted-foreground">
          <template v-if="logs.isFetchingNextPage.value">
            {{ chronological ? 'Loading more logs…' : 'Loading older logs…' }}
          </template>
          <template v-else-if="!logs.hasNextPage.value">
            {{ chronological ? 'End of the range.' : 'Start of the range.' }}
          </template>
        </div>
      </template>
    </main>

    <button
      v-if="unseen > 0"
      type="button"
      class="fixed bottom-6 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-foreground px-3.5 py-1.5 text-xs font-medium text-background shadow-lg"
      @click="backToTop"
    >
      <ArrowUp class="size-3.5" />
      {{ plural(unseen, 'new log') }}
    </button>
  </div>
</template>
