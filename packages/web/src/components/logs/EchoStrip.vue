<script setup lang="ts">
import type { Histogram } from '@/lib/api'
import type { Level } from '@/lib/levels'
import { computed, ref, watch } from 'vue'
import { plural } from '@/lib/format'
import { LEVEL_BAR, LEVEL_TEXT, levelOf, LEVELS } from '@/lib/levels'
import { formatShort, formatTick } from '@/lib/time'

const props = defineProps<{
  histogram: Histogram | undefined
  range: { from: Date, to: Date }
}>()

const emit = defineEmits<{
  zoom: [range: { from: Date, to: Date }]
}>()

const TICKS = 5
// Severe levels sit at the bottom of each bar so a single error stays visible under thousands of info lines.
const STACK_ORDER = [...LEVELS].reverse()
const MIN_SEGMENT_PX = 2
const HEIGHT_PX = 56

interface Bar {
  start: Date
  total: number
  counts: Map<Level['name'], number>
}

const bars = computed<Bar[]>(() => {
  const data = props.histogram
  if (!data)
    return []
  const byStart = new Map(data.buckets.map(b => [new Date(b.start).getTime(), b.levels]))
  const result: Bar[] = []
  for (let t = props.range.from.getTime(); t < props.range.to.getTime(); t += data.bucketMs) {
    const counts = new Map<Level['name'], number>()
    for (const [level, count] of Object.entries(byStart.get(t) ?? {})) {
      const name = levelOf(Number(level)).name
      counts.set(name, (counts.get(name) ?? 0) + count)
    }
    result.push({ start: new Date(t), total: [...counts.values()].reduce((a, n) => a + n, 0), counts })
  }
  return result
})

const max = computed(() => Math.max(1, ...bars.value.map(b => b.total)))

function segments(bar: Bar) {
  return STACK_ORDER
    .filter(level => bar.counts.get(level.name))
    .map((level) => {
      const count = bar.counts.get(level.name)!
      return { level, count, height: Math.max(MIN_SEGMENT_PX, (count / max.value) * HEIGHT_PX) }
    })
}

const ticks = computed(() => {
  const span = props.range.to.getTime() - props.range.from.getTime()
  return Array.from({ length: TICKS }, (_, i) => formatTick(new Date(props.range.from.getTime() + (span * i) / (TICKS - 1)), span))
})

const hovered = ref<Bar>()
watch(bars, () => {
  hovered.value = undefined
})

function zoom(bar: Bar): void {
  if (bar.total > 0)
    emit('zoom', { from: bar.start, to: new Date(bar.start.getTime() + props.histogram!.bucketMs) })
}
</script>

<template>
  <div class="select-none" aria-hidden="true">
    <div class="mb-1.5 flex h-4 items-baseline gap-3 text-xs text-muted-foreground tabular-nums">
      <template v-if="hovered">
        <span class="text-foreground">{{ formatShort(hovered.start) }}</span>
        <span>{{ plural(hovered.total, 'log') }}</span>
        <span v-for="level in STACK_ORDER.filter(l => hovered!.counts.get(l.name))" :key="level.name" :class="LEVEL_TEXT[level.name]">
          {{ hovered.counts.get(level.name)!.toLocaleString() }} {{ level.name }}
        </span>
        <span v-if="hovered.total" class="ml-auto">Click to zoom in</span>
      </template>
    </div>
    <div class="flex items-end gap-px border-b border-border" :style="{ height: `${HEIGHT_PX}px` }" @mouseleave="hovered = undefined">
      <div
        v-for="bar in bars"
        :key="bar.start.getTime()"
        class="flex h-full flex-1 flex-col-reverse"
        :class="[bar.total && 'cursor-zoom-in', hovered === bar && 'bg-sonar/10']"
        @mouseenter="hovered = bar"
        @click="zoom(bar)"
      >
        <div
          v-for="segment in segments(bar)"
          :key="segment.level.name"
          class="w-full first:rounded-none last:rounded-t-[1px]"
          :class="LEVEL_BAR[segment.level.name]"
          :style="{ height: `${segment.height}px` }"
        />
      </div>
    </div>
    <div class="mt-1 flex justify-between text-[11px] text-muted-foreground tabular-nums">
      <span v-for="(tick, i) in ticks" :key="i">{{ tick }}</span>
    </div>
  </div>
</template>
