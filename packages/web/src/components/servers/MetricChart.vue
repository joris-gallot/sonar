<script setup lang="ts">
import { computed, ref } from 'vue'
import { formatTick } from '@/lib/time'

export interface ChartSeries {
  label: string
  // One value per point, null where nothing was measured.
  values: (number | null)[]
  // Tailwind stroke / fill classes: the accent for the main series, a neutral for the second.
  stroke: string
  fill?: string
}

const props = defineProps<{
  title: string
  times: string[]
  series: ChartSeries[]
  from: Date
  to: Date
  format: (value: number) => string
  // A fixed top (100 %, the host's memory) when the scale has a meaning; else the data's peak.
  max?: number
}>()

const W = 600
const H = 140

const top = computed(() => props.max ?? Math.max(1e-9, ...props.series.flatMap(s => s.values.filter((v): v is number => v !== null))) * 1.15)
const span = computed(() => props.to.getTime() - props.from.getTime())
const xs = computed(() => props.times.map(t => ((new Date(t).getTime() - props.from.getTime()) / span.value) * W))
const y = (v: number) => H - Math.min(1, v / top.value) * H

// A gap in the data (Vector down) breaks the line instead of drawing across it.
const gapMs = computed(() => {
  const steps = props.times.slice(1).map((t, i) => new Date(t).getTime() - new Date(props.times[i]!).getTime())
  const typical = steps.sort((a, b) => a - b)[Math.floor(steps.length / 2)] ?? span.value
  return typical * 3
})

function segments(values: (number | null)[]): { x: number, y: number }[][] {
  const out: { x: number, y: number }[][] = []
  let current: { x: number, y: number }[] = []
  values.forEach((v, i) => {
    const gap = i > 0 && new Date(props.times[i]!).getTime() - new Date(props.times[i - 1]!).getTime() > gapMs.value
    if (v === null || gap) {
      if (current.length)
        out.push(current)
      current = []
    }
    if (v !== null)
      current.push({ x: xs.value[i]!, y: y(v) })
  })
  if (current.length)
    out.push(current)
  return out
}

const paths = computed(() => props.series.map(s => segments(s.values).map(points => ({
  line: points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(''),
  area: `M${points[0]!.x.toFixed(1)},${H}${points.map(p => `L${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('')}L${points.at(-1)!.x.toFixed(1)},${H}Z`,
}))))

const latest = computed(() => props.series.map((s) => {
  const value = [...s.values].reverse().find(v => v !== null)
  return value === undefined || value === null ? '–' : props.format(value)
}))

const ticks = computed(() => [0, 0.25, 0.5, 0.75].map(f => ({ left: `${f * 100}%`, text: formatTick(new Date(props.from.getTime() + f * span.value), span.value) })))

const hovered = ref<number>()
function hover(event: MouseEvent): void {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const x = ((event.clientX - box.left) / box.width) * W
  let best: number | undefined
  xs.value.forEach((px, i) => {
    if (best === undefined || Math.abs(px - x) < Math.abs(xs.value[best]! - x))
      best = i
  })
  hovered.value = best
}
</script>

<template>
  <figure class="min-w-0">
    <figcaption class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <span class="text-sm font-medium">{{ title }}</span>
      <span class="flex gap-3 text-xs text-muted-foreground tabular-nums">
        <span v-for="(s, i) in series" :key="s.label" class="inline-flex items-center gap-1.5">
          <span v-if="series.length > 1" class="h-0.5 w-3 rounded-full" :class="s.stroke.replace('stroke-', 'bg-')" />
          <template v-if="series.length > 1">{{ s.label }}</template>
          <span class="text-foreground">{{ latest[i] }}</span>
        </span>
      </span>
    </figcaption>
    <div class="relative mt-2 h-28" @mousemove="hover" @mouseleave="hovered = undefined">
      <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" class="size-full overflow-visible" role="img" :aria-label="title">
        <line v-for="f in [0.5, 1]" :key="f" x1="0" :x2="W" :y1="H * (1 - f)" :y2="H * (1 - f)" class="stroke-border" stroke-dasharray="2 4" vector-effect="non-scaling-stroke" />
        <line x1="0" :x2="W" :y1="H" :y2="H" class="stroke-border" vector-effect="non-scaling-stroke" />
        <g v-for="(s, i) in series" :key="s.label">
          <template v-for="(p, j) in paths[i]" :key="j">
            <path v-if="s.fill" :d="p.area" :class="s.fill" />
            <path :d="p.line" fill="none" :class="s.stroke" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
          </template>
        </g>
        <line v-if="hovered !== undefined" :x1="xs[hovered]" :x2="xs[hovered]" y1="0" :y2="H" class="stroke-foreground/30" vector-effect="non-scaling-stroke" />
      </svg>
      <span class="pointer-events-none absolute top-0 right-0 -translate-y-1/2 bg-background pl-1 text-[10px] text-muted-foreground tabular-nums">{{ format(top) }}</span>
      <div
        v-if="hovered !== undefined"
        class="pointer-events-none absolute top-0 z-10 -translate-y-full rounded-md border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap shadow-md"
        :class="xs[hovered]! > W / 2 ? '-translate-x-full' : ''"
        :style="{ left: `${(xs[hovered]! / W) * 100}%` }"
      >
        <p class="font-medium">
          {{ new Date(times[hovered]!).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) }}
        </p>
        <p v-for="s in series" :key="s.label" class="text-muted-foreground tabular-nums">
          <template v-if="series.length > 1">
            {{ s.label }}
          </template>
          {{ s.values[hovered] === null || s.values[hovered] === undefined ? '–' : format(s.values[hovered]!) }}
        </p>
      </div>
    </div>
    <div class="relative mt-1.5 h-4 text-[11px] text-muted-foreground">
      <span v-for="t in ticks" :key="t.left" class="absolute whitespace-nowrap" :style="{ left: t.left }">{{ t.text }}</span>
    </div>
  </figure>
</template>
