<script setup lang="ts">
import { computed, ref } from 'vue'

export interface Bucket { start: string | Date, count: number, visitors: number }

const props = defineProps<{
  buckets: Bucket[]
  // 'hour' or 'day', as the API picked for the range.
  unit: string
  from: string
  to: string
  // Labels of the two series: total hits, and the visitors among them.
  countLabel: string
}>()

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

// Every bucket of the range, empty ones included, so a quiet hour shows as a gap.
const slots = computed(() => {
  const byStart = new Map(props.buckets.map(b => [new Date(b.start).getTime(), b]))
  const step = props.unit === 'hour' ? HOUR_MS : DAY_MS
  const first = new Date(props.from)
  if (props.unit === 'hour')
    first.setMinutes(0, 0, 0)
  else
    first.setHours(0, 0, 0, 0)
  const out: { start: Date, count: number, visitors: number }[] = []
  for (let t = first.getTime(); t < new Date(props.to).getTime(); t += step) {
    // Day steps cross DST changes: snap to the local midnight the server bucketed on.
    const start = new Date(t)
    if (props.unit === 'day')
      start.setHours(0, 0, 0, 0)
    const hit = byStart.get(start.getTime())
    out.push({ start, count: hit?.count ?? 0, visitors: hit?.visitors ?? 0 })
  }
  return out
})
const peak = computed(() => Math.max(1, ...slots.value.map(s => s.count)))

function label(d: Date) {
  return props.unit === 'hour'
    ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
// A handful of axis labels, whatever the number of bars.
const ticks = computed(() => {
  const n = slots.value.length
  const every = Math.max(1, Math.ceil(n / 6))
  return slots.value.map((s, i) => ({ i, text: i % every === 0 ? label(s.start) : '' }))
})

const hovered = ref<number>()
</script>

<template>
  <figure>
    <figcaption class="flex gap-4 text-xs text-muted-foreground">
      <span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-sm bg-sonar/30" />{{ countLabel }}</span>
      <span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-sm bg-sonar" />Visitors</span>
    </figcaption>
    <div class="relative mt-3 flex h-48 items-end gap-0.5" role="img" :aria-label="`${countLabel} and visitors per ${unit}`" @mouseleave="hovered = undefined">
      <!-- Each slot: the hits bar, with the visitors among them drawn inside it from the baseline. -->
      <div v-for="(slot, i) in slots" :key="i" class="relative flex h-full flex-1 items-end" @mouseenter="hovered = i">
        <div class="relative w-full rounded-t-[3px] bg-sonar/30" :class="hovered === i && 'bg-sonar/45'" :style="{ height: slot.count ? `${Math.max(2, (slot.count / peak) * 100)}%` : '0' }">
          <div class="absolute inset-x-0 bottom-0 rounded-t-[3px] bg-sonar" :style="{ height: slot.count ? `${(slot.visitors / slot.count) * 100}%` : '0' }" />
        </div>
      </div>
      <div
        v-if="hovered !== undefined"
        class="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-md border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap shadow-md"
        :style="{ left: `${((hovered + 0.5) / slots.length) * 100}%` }"
      >
        <p class="font-medium">
          {{ unit === 'hour' ? slots[hovered]!.start.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : slots[hovered]!.start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) }}
        </p>
        <p class="text-muted-foreground tabular-nums">
          {{ slots[hovered]!.count.toLocaleString() }} {{ countLabel.toLowerCase() }}, {{ slots[hovered]!.visitors.toLocaleString() }} visitors
        </p>
      </div>
    </div>
    <div class="mt-1.5 flex gap-0.5 text-[11px] text-muted-foreground">
      <span v-for="t in ticks" :key="t.i" class="flex-1 overflow-visible whitespace-nowrap">{{ t.text }}</span>
    </div>
  </figure>
</template>
