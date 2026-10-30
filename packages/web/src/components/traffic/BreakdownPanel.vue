<script setup lang="ts">
import type { Dimension } from '@/composables/useTraffic'
import { computed, ref } from 'vue'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useBreakdown } from '@/composables/useTraffic'

const props = defineProps<{
  title: string
  siteId: string
  range: { from: string, to: string, tz: string }
  tabs: { dimension: Dimension, label: string }[]
}>()

const dimension = ref<Dimension>(props.tabs[0]!.dimension)
const current = computed({
  get: () => dimension.value,
  set: (value) => {
    if (value)
      dimension.value = value
  },
})
const data = useBreakdown(() => props.siteId, () => props.range, dimension)
const rows = computed(() => data.data.value ?? [])
const top = computed(() => Math.max(1, ...rows.value.map(r => r.visitors)))

const countries = new Intl.DisplayNames(undefined, { type: 'region' })
const languages = new Intl.DisplayNames(undefined, { type: 'language' })

function display(value: string | null): string {
  if (value === null || value === '')
    return dimension.value === 'referrer' ? 'Direct' : 'Unknown'
  try {
    if (dimension.value === 'country')
      return countries.of(value) ?? value
    if (dimension.value === 'language')
      return languages.of(value) ?? value
  }
  catch {}
  if (dimension.value === 'device' || dimension.value === 'browser')
    return value.charAt(0).toUpperCase() + value.slice(1)
  return value
}
</script>

<template>
  <section :aria-label="title" class="min-w-0">
    <!-- Same height with or without tabs, so side-by-side panels keep their rows aligned. -->
    <div class="flex min-h-8 items-center justify-between gap-3">
      <h2 class="text-sm font-semibold">
        {{ title }}
      </h2>
      <ToggleGroup v-if="tabs.length > 1" v-model="current" type="single" size="sm" variant="outline" :aria-label="`${title} by`">
        <ToggleGroupItem v-for="tab in tabs" :key="tab.dimension" :value="tab.dimension" class="px-2 text-xs">
          {{ tab.label }}
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
    <div class="mt-3 flex justify-between text-[11px] text-muted-foreground">
      <span>{{ tabs.find(t => t.dimension === dimension)?.label }}</span>
      <span>Visitors</span>
    </div>
    <p v-if="data.isPending.value" class="mt-2 text-sm text-muted-foreground">
      Loading…
    </p>
    <p v-else-if="!rows.length" class="mt-2 text-sm text-muted-foreground">
      No data for this period.
    </p>
    <ol v-else class="mt-1 grid grid-cols-1 gap-1">
      <li v-for="row in rows" :key="row.value ?? ''" class="relative flex items-center justify-between gap-3 rounded px-2 py-1 text-sm">
        <!-- Share of the top row, behind the label. -->
        <span class="absolute inset-y-0 left-0 rounded bg-sonar/10" :style="{ width: `${(row.visitors / top) * 100}%` }" />
        <span class="relative min-w-0 truncate" :class="dimension === 'path' && 'font-mono text-[13px]'" :title="row.value ?? undefined">{{ display(row.value) }}</span>
        <span class="relative text-muted-foreground tabular-nums">{{ row.visitors.toLocaleString() }}</span>
      </li>
    </ol>
  </section>
</template>
