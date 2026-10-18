<script setup lang="ts">
import type { UptimeCheck } from '@/composables/useUptime'
import { computed, ref } from 'vue'
import { dayKey, formatUptime } from './format'

const props = withDefaults(defineProps<{ days: UptimeCheck['days'], count?: number, size?: 'sm' | 'md' }>(), { count: 30, size: 'sm' })

// Every day of the window, days without results included, oldest first.
const slots = computed(() => {
  const byDay = new Map(props.days.map(d => [d.day, d]))
  const today = new Date()
  return Array.from({ length: props.count }, (_, i) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (props.count - 1 - i))
    const day = byDay.get(dayKey(date))
    // Colored by confirmed outages: a lone failed request is a blip, not a red day.
    const tone = !day ? 'bg-muted' : day.outage === 'down' ? 'bg-level-error' : day.outage === 'degraded' ? 'bg-level-warn' : 'bg-sonar'
    return { date, day, tone }
  })
})

const hovered = ref<number>()
const hoveredSlot = computed(() => hovered.value === undefined ? undefined : slots.value[hovered.value])
</script>

<template>
  <div class="relative" @mouseleave="hovered = undefined">
    <div class="flex gap-[2px]" :class="size === 'md' ? 'h-8' : 'h-5'" role="img" :aria-label="`Uptime over the last ${count} days`">
      <span
        v-for="(slot, i) in slots"
        :key="i"
        class="flex-1 rounded-[2px] transition-opacity"
        :class="[slot.tone, hovered !== undefined && hovered !== i && 'opacity-60']"
        @mouseenter="hovered = i"
      />
    </div>
    <div
      v-if="hoveredSlot"
      class="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-md border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap shadow-md"
      :style="{ left: `${((hovered! + 0.5) / slots.length) * 100}%` }"
    >
      <p class="font-medium">
        {{ hoveredSlot.date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) }}
      </p>
      <p v-if="!hoveredSlot.day" class="text-muted-foreground">
        Not checked
      </p>
      <template v-else>
        <p class="text-muted-foreground tabular-nums">
          {{ formatUptime((hoveredSlot.day.total - hoveredSlot.day.down) / hoveredSlot.day.total) }} up, {{ hoveredSlot.day.total.toLocaleString() }} checks
        </p>
        <p v-if="hoveredSlot.day.outage" :class="hoveredSlot.day.outage === 'down' ? 'text-level-error' : 'text-level-warn'">
          {{ hoveredSlot.day.outage === 'down' ? 'Outage' : 'Degraded for a while' }}
        </p>
        <p v-if="hoveredSlot.day.down" class="text-muted-foreground tabular-nums">
          {{ hoveredSlot.day.down }} failed {{ hoveredSlot.day.down === 1 ? 'check' : 'checks' }}
        </p>
        <p v-if="hoveredSlot.day.degraded" class="text-muted-foreground tabular-nums">
          {{ hoveredSlot.day.degraded }} degraded {{ hoveredSlot.day.degraded === 1 ? 'answer' : 'answers' }}
        </p>
      </template>
    </div>
  </div>
</template>
