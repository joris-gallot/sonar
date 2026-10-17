<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useEventProperties, useEvents } from '@/composables/useTraffic'
import TrafficChart from './TrafficChart.vue'

const props = defineProps<{ siteId: string, range: { from: string, to: string, tz: string } }>()

const events = useEvents(() => props.siteId, () => props.range)
const rows = computed(() => events.data.value?.events ?? [])
const total = computed(() => rows.value.reduce((sum, r) => sum + r.count, 0))
const topCount = computed(() => Math.max(1, ...rows.value.map(r => r.count)))

// Properties of the picked event, then the values of the picked property.
const event = ref<string>()
const property = ref<string>()
watch(() => props.siteId, () => {
  event.value = undefined
})
watch(event, () => {
  property.value = undefined
})
const properties = useEventProperties(() => props.siteId, () => props.range, event, () => undefined)
const values = useEventProperties(() => props.siteId, () => props.range, event, property)
const topValue = computed(() => Math.max(1, ...(values.data.value ?? []).map(v => v.count)))
</script>

<template>
  <div class="grid gap-8">
    <dl class="grid grid-cols-2 gap-6 sm:grid-cols-4">
      <div>
        <dt class="text-xs text-muted-foreground">
          Events
        </dt>
        <dd class="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
          {{ total.toLocaleString() }}
        </dd>
      </div>
      <div>
        <dt class="text-xs text-muted-foreground">
          Unique events
        </dt>
        <dd class="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
          {{ rows.length.toLocaleString() }}
        </dd>
      </div>
    </dl>

    <TrafficChart v-if="events.data.value" :buckets="events.data.value.buckets" :unit="events.data.value.unit" :from="range.from" :to="range.to" count-label="Events" />

    <div class="grid gap-8 lg:grid-cols-2">
      <section aria-labelledby="events-title" class="min-w-0">
        <h2 id="events-title" class="text-sm font-semibold">
          Events
        </h2>
        <p v-if="events.isPending.value" class="mt-3 text-sm text-muted-foreground">
          Loading…
        </p>
        <p v-else-if="!rows.length" class="mt-3 text-sm text-muted-foreground">
          No events in this period. Tag elements with <span class="font-mono text-xs">data-umami-event="name"</span> or call <span class="font-mono text-xs">umami.track('name')</span>.
        </p>
        <template v-else>
          <div class="mt-3 grid grid-cols-[minmax(0,1fr)_4rem_4rem] gap-3 px-2 text-[11px] text-muted-foreground">
            <span>Event</span><span class="text-right">Visitors</span><span class="text-right">Count</span>
          </div>
          <ol class="mt-1 grid gap-1">
            <li v-for="row in rows" :key="row.value ?? ''">
              <button
                type="button"
                class="relative grid w-full grid-cols-[minmax(0,1fr)_4rem_4rem] items-center gap-3 rounded px-2 py-1 text-left text-sm hover:bg-muted/60"
                :class="event === row.value && 'ring-1 ring-sonar/50'"
                :aria-pressed="event === row.value"
                @click="event = event === row.value ? undefined : row.value ?? undefined"
              >
                <span class="absolute inset-y-0 left-0 rounded bg-sonar/10" :style="{ width: `${(row.count / topCount) * 100}%` }" />
                <span class="relative truncate font-mono text-[13px]">{{ row.value }}</span>
                <span class="relative text-right text-muted-foreground tabular-nums">{{ row.visitors.toLocaleString() }}</span>
                <span class="relative text-right tabular-nums">{{ row.count.toLocaleString() }}</span>
              </button>
            </li>
          </ol>
        </template>
      </section>

      <section aria-labelledby="properties-title" class="min-w-0">
        <h2 id="properties-title" class="text-sm font-semibold">
          Properties
        </h2>
        <p v-if="!event" class="mt-3 text-sm text-muted-foreground">
          Pick an event to see the properties sent with it.
        </p>
        <p v-else-if="properties.data.value && !properties.data.value.length" class="mt-3 text-sm text-muted-foreground">
          <span class="font-mono text-xs">{{ event }}</span> is sent without properties.
        </p>
        <template v-else-if="properties.data.value">
          <div class="mt-3 flex flex-wrap gap-1.5">
            <button
              v-for="p in properties.data.value"
              :key="p.value"
              type="button"
              class="rounded-md border px-2 py-0.5 font-mono text-xs hover:bg-muted"
              :class="property === p.value && 'border-sonar bg-sonar/10'"
              :aria-pressed="property === p.value"
              @click="property = p.value"
            >
              {{ p.value }}
            </button>
          </div>
          <p v-if="!property" class="mt-3 text-sm text-muted-foreground">
            Pick a property to see its values.
          </p>
          <ol v-else-if="values.data.value" class="mt-3 grid gap-1">
            <li v-for="v in values.data.value" :key="v.value ?? ''" class="relative flex items-center justify-between gap-3 rounded px-2 py-1 text-sm">
              <span class="absolute inset-y-0 left-0 rounded bg-sonar/10" :style="{ width: `${(v.count / topValue) * 100}%` }" />
              <span class="relative truncate font-mono text-[13px]">{{ v.value }}</span>
              <span class="relative text-muted-foreground tabular-nums">{{ v.count.toLocaleString() }}</span>
            </li>
          </ol>
        </template>
      </section>
    </div>
  </div>
</template>
