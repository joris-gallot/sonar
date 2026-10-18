<script setup lang="ts">
import type { UptimeDetail } from '@/composables/useUptime'
import { computed, ref } from 'vue'

const props = defineProps<{ responses: UptimeDetail['responses'], bucketMinutes: number }>()

const DAY_MS = 24 * 60 * 60 * 1000

// Every bucket of the last day, unchecked ones included, aligned like the server's (multiples of the bucket).
const slots = computed(() => {
  const step = props.bucketMinutes * 60_000
  const byStart = new Map(props.responses.map(r => [new Date(r.start).getTime(), r]))
  const last = Math.floor(Date.now() / step) * step
  const out: { start: Date, bucket?: UptimeDetail['responses'][number] }[] = []
  for (let t = last - DAY_MS + step; t <= last; t += step)
    out.push({ start: new Date(t), bucket: byStart.get(t) })
  return out
})
const peak = computed(() => Math.max(1, ...slots.value.map(s => s.bucket?.avgMs ?? 0)))

const TONE = { up: 'bg-sonar/70', degraded: 'bg-level-warn', down: 'bg-level-error' }

// Failed buckets stand full height: there is no answer time to draw, and they must not hide among short bars.
function height(slot: (typeof slots.value)[number]): string {
  const b = slot.bucket
  if (!b)
    return '0'
  if (b.worst === 'down' && b.avgMs === null)
    return '100%'
  return `${Math.max(3, ((b.avgMs ?? 0) / peak.value) * 100)}%`
}

const ticks = computed(() => slots.value.map((s, i) => ({
  i,
  text: i % Math.ceil(slots.value.length / 4) === 0 ? s.start.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '',
})))

const hovered = ref<number>()
const hoveredSlot = computed(() => hovered.value === undefined ? undefined : slots.value[hovered.value])
</script>

<template>
  <figure>
    <figcaption class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span>Answer time, last 24 hours</span>
      <span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-sm bg-level-warn" />Degraded</span>
      <span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-sm bg-level-error" />Failed</span>
    </figcaption>
    <div class="relative mt-3 flex h-32 items-end gap-px" role="img" :aria-label="`Answer time per ${bucketMinutes} minutes over the last day`" @mouseleave="hovered = undefined">
      <div v-for="(slot, i) in slots" :key="i" class="flex h-full flex-1 items-end" @mouseenter="hovered = i">
        <div
          class="w-full rounded-t-[2px]"
          :class="[slot.bucket ? TONE[slot.bucket.worst] : '', hovered === i && 'opacity-80']"
          :style="{ height: height(slot) }"
        />
      </div>
      <div
        v-if="hoveredSlot"
        class="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-md border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap shadow-md"
        :style="{ left: `${((hovered! + 0.5) / slots.length) * 100}%` }"
      >
        <p class="font-medium">
          {{ hoveredSlot.start.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) }}
        </p>
        <p v-if="!hoveredSlot.bucket" class="text-muted-foreground">
          Not checked
        </p>
        <template v-else>
          <p v-if="hoveredSlot.bucket.avgMs !== null" class="text-muted-foreground tabular-nums">
            {{ hoveredSlot.bucket.avgMs }} ms on average
          </p>
          <p v-if="hoveredSlot.bucket.worst !== 'up'" :class="hoveredSlot.bucket.worst === 'down' ? 'text-level-error' : 'text-level-warn'">
            {{ hoveredSlot.bucket.worst === 'down' ? 'Failed' : 'Degraded' }} at least once
          </p>
        </template>
      </div>
    </div>
    <div class="mt-1.5 flex gap-px text-[11px] text-muted-foreground">
      <span v-for="t in ticks" :key="t.i" class="flex-1 overflow-visible whitespace-nowrap">{{ t.text }}</span>
    </div>
  </figure>
</template>
