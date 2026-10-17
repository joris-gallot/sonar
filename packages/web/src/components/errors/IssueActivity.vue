<script setup lang="ts">
import { computed } from 'vue'
import { formatDay } from '@/lib/time'

const props = defineProps<{ daily: { day: string, count: number }[] }>()

const DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000

// Every day of the last two weeks, empty days included, so a pause shows as a gap.
const days = computed(() => {
  const counts = new Map(props.daily.map(d => [d.day, d.count]))
  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)
  return Array.from({ length: DAYS }, (_, i) => {
    const date = new Date(today.getTime() - (DAYS - 1 - i) * DAY_MS)
    const key = date.toISOString().slice(0, 10)
    return { key, date, count: counts.get(key) ?? 0 }
  })
})
const peak = computed(() => Math.max(1, ...days.value.map(d => d.count)))
</script>

<template>
  <figure>
    <div class="flex h-10 items-end gap-0.5" role="img" :aria-label="`Events per day over the last ${DAYS} days: ${days.map(d => d.count).join(', ')}`">
      <div
        v-for="day in days"
        :key="day.key"
        class="flex-1 rounded-sm"
        :class="day.count ? 'bg-level-error/70' : 'bg-muted'"
        :style="{ height: day.count ? `${Math.max(12, (day.count / peak) * 100)}%` : '3px' }"
        :title="`${formatDay(day.date)}: ${day.count} event${day.count === 1 ? '' : 's'}`"
      />
    </div>
    <figcaption class="mt-1 flex justify-between text-[11px] text-muted-foreground">
      <span>{{ formatDay(days[0]!.date) }}</span>
      <span>Today</span>
    </figcaption>
  </figure>
</template>
