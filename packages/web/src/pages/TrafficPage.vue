<script setup lang="ts">
import type { Metric } from '@/components/traffic/MetricsBar.vue'
import type { RangeKey } from '@/composables/useTraffic'
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import AppHeader from '@/components/AppHeader.vue'
import BreakdownPanel from '@/components/traffic/BreakdownPanel.vue'
import EventsView from '@/components/traffic/EventsView.vue'
import MetricsBar from '@/components/traffic/MetricsBar.vue'
import TrafficChart from '@/components/traffic/TrafficChart.vue'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { RANGES, resolveRange, useOverview, useSites } from '@/composables/useTraffic'

const route = useRoute()
const router = useRouter()
const single = (value: unknown): string | undefined => (Array.isArray(value) ? value[0] : value) ?? undefined

const sites = useSites()

// Site, range and tab live in the URL, so a view can be bookmarked.
const siteId = computed(() => single(route.query.site) ?? sites.data.value?.[0]?.id)
const rangeKey = computed<RangeKey>(() => RANGES.find(r => r.key === single(route.query.range))?.key ?? '7d')
const tab = computed(() => single(route.query.tab) === 'events' ? 'events' : 'overview')

function update(patch: Record<string, string | undefined>): void {
  void router.replace({ query: { ...route.query, ...patch } })
}

// Pinned when the range or site changes, so every panel shares the same window.
const now = ref(Date.now())
watch([rangeKey, siteId], () => {
  now.value = Date.now()
})
const range = computed(() => resolveRange(rangeKey.value, now.value))

const overview = useOverview(siteId, range)

const integer = (n: number) => Math.round(n).toLocaleString()
const percent = (n: number) => `${Math.round(n * 100)}%`
function duration(seconds: number): string {
  const s = Math.round(seconds)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

const metrics = computed<Metric[]>(() => {
  const data = overview.data.value
  if (!data)
    return []
  const { summary: s, previous: p } = data
  return [
    { label: 'Visitors', value: s.visitors, previous: p.visitors, format: integer },
    { label: 'Visits', value: s.visits, previous: p.visits, format: integer },
    { label: 'Views', value: s.pageviews, previous: p.pageviews, format: integer },
    { label: 'Bounce rate', value: s.bounceRate, previous: p.bounceRate, format: percent, lowerIsBetter: true },
    { label: 'Visit duration', value: s.visitDuration, previous: p.visitDuration, format: duration },
  ]
})

const siteModel = computed({
  get: () => siteId.value ?? '',
  set: value => update({ site: value }),
})
const rangeModel = computed({
  get: () => rangeKey.value,
  set: value => value && update({ range: value === '7d' ? undefined : value }),
})
const tabModel = computed({
  get: () => tab.value,
  set: value => value && update({ tab: value === 'overview' ? undefined : value }),
})
</script>

<template>
  <div class="flex min-h-svh flex-col">
    <header class="border-b bg-background pb-3">
      <AppHeader />
    </header>

    <main class="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <div class="flex flex-wrap items-center gap-3">
        <h1 class="mr-auto text-lg font-semibold tracking-tight">
          Traffic
        </h1>
        <Select v-if="sites.data.value?.length" v-model="siteModel">
          <SelectTrigger size="sm" class="w-48" aria-label="Site">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="s in sites.data.value" :key="s.id" :value="s.id">
              {{ s.name }}
            </SelectItem>
          </SelectContent>
        </Select>
        <ToggleGroup v-model="rangeModel" type="single" variant="outline" size="sm" aria-label="Period">
          <ToggleGroupItem v-for="r in RANGES" :key="r.key" :value="r.key" class="px-2.5 text-xs">
            {{ r.label }}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <p v-if="sites.isPending.value" class="mt-8 text-sm text-muted-foreground">
        Loading…
      </p>
      <div v-else-if="!sites.data.value?.length" class="mt-10 text-sm">
        <p class="font-medium">
          No website yet.
        </p>
        <p class="mt-1 text-muted-foreground">
          Add one in <RouterLink to="/settings" class="font-medium text-foreground underline underline-offset-2">
            Settings
          </RouterLink> and put its script tag on the site.
        </p>
      </div>
      <template v-else-if="siteId">
        <ToggleGroup v-model="tabModel" type="single" variant="outline" size="sm" class="mt-5" aria-label="View">
          <ToggleGroupItem value="overview" class="px-3 text-xs">
            Overview
          </ToggleGroupItem>
          <ToggleGroupItem value="events" class="px-3 text-xs">
            Events
          </ToggleGroupItem>
        </ToggleGroup>

        <div v-if="tab === 'overview'" class="mt-6 grid gap-10">
          <MetricsBar :metrics="metrics" />
          <TrafficChart v-if="overview.data.value" :buckets="overview.data.value.buckets" :unit="overview.data.value.unit" :from="range.from" :to="range.to" count-label="Views" />
          <div class="grid gap-10 md:grid-cols-2">
            <BreakdownPanel title="Pages" :site-id="siteId" :range="range" :tabs="[{ dimension: 'path', label: 'Page' }, { dimension: 'hostname', label: 'Host' }]" />
            <BreakdownPanel title="Sources" :site-id="siteId" :range="range" :tabs="[{ dimension: 'referrer', label: 'Referrer' }]" />
            <BreakdownPanel title="Environment" :site-id="siteId" :range="range" :tabs="[{ dimension: 'browser', label: 'Browser' }, { dimension: 'os', label: 'OS' }, { dimension: 'device', label: 'Device' }]" />
            <BreakdownPanel title="Location" :site-id="siteId" :range="range" :tabs="[{ dimension: 'country', label: 'Country' }, { dimension: 'language', label: 'Language' }]" />
          </div>
        </div>
        <EventsView v-else class="mt-6" :site-id="siteId" :range="range" />
      </template>
    </main>
  </div>
</template>
