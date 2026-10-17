<script setup lang="ts">
import { ArrowDown, ArrowUp } from '@lucide/vue'
import { computed } from 'vue'

export interface Metric {
  label: string
  value: number
  previous: number
  format: (value: number) => string
  // Bounce rate: going down is good.
  lowerIsBetter?: boolean
}

const props = defineProps<{ metrics: Metric[] }>()

const rows = computed(() => props.metrics.map((m) => {
  const change = m.previous ? (m.value - m.previous) / m.previous : undefined
  const good = change !== undefined && (m.lowerIsBetter ? change < 0 : change > 0)
  return { ...m, change, good }
}))
</script>

<template>
  <dl class="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-5">
    <div v-for="m in rows" :key="m.label">
      <dt class="text-xs text-muted-foreground">
        {{ m.label }}
      </dt>
      <dd class="mt-1 flex items-baseline gap-2">
        <span class="text-2xl font-semibold tracking-tight tabular-nums">{{ m.format(m.value) }}</span>
        <span
          v-if="m.change !== undefined && Math.abs(m.change) >= 0.005"
          class="inline-flex items-center text-xs tabular-nums"
          :class="m.good ? 'text-sonar' : 'text-level-error'"
          :title="`Previous period: ${m.format(m.previous)}`"
        >
          <component :is="m.change > 0 ? ArrowUp : ArrowDown" class="size-3" :aria-label="m.change > 0 ? 'up' : 'down'" />
          {{ Math.round(Math.abs(m.change) * 100) }}%
        </span>
      </dd>
    </div>
  </dl>
</template>
