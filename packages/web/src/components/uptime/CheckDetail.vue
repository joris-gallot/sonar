<script setup lang="ts">
import type { UptimeCheck } from '@/composables/useUptime'
import { ExternalLink } from '@lucide/vue'
import { computed } from 'vue'
import { useUptimeCheck } from '@/composables/useUptime'
import { timeAgo } from '@/lib/format'
import { formatShort } from '@/lib/time'
import { formatDuration, formatInterval, formatUptime, STATE_DOT, STATE_LABEL } from './format'
import ResponseChart from './ResponseChart.vue'
import UptimeDays from './UptimeDays.vue'

const props = defineProps<{ check: UptimeCheck }>()

const detail = useUptimeCheck(() => props.check.id)

const since = computed(() => props.check.statusSince && props.check.status !== 'pending'
  ? `for ${formatDuration(Date.now() - new Date(props.check.statusSince).getTime())}`
  : '')

const SERVICE_TONE: Record<string, string> = { ok: 'bg-sonar', degraded: 'bg-level-warn', error: 'bg-level-error' }

const metrics = computed(() => [
  { label: 'Uptime, 24 h', value: formatUptime(props.check.uptime24h) },
  { label: 'Uptime, 30 days', value: formatUptime(props.check.uptime30d) },
  { label: 'Answer time, 24 h', value: props.check.avgResponseMs === null ? '–' : `${props.check.avgResponseMs} ms` },
  { label: 'Last answer', value: props.check.last?.httpStatus ? `HTTP ${props.check.last.httpStatus}` : props.check.last ? 'None' : '–' },
])
</script>

<template>
  <article :aria-labelledby="`check-${check.id}`">
    <p class="flex items-center gap-2 text-sm">
      <span class="size-2.5 rounded-full" :class="STATE_DOT[check.status]" />
      <span class="font-medium">{{ STATE_LABEL[check.status] }}</span>
      <span class="text-muted-foreground">{{ since }}</span>
    </p>
    <h1 :id="`check-${check.id}`" class="mt-2 text-xl font-semibold tracking-tight">
      {{ check.name }}
    </h1>
    <a :href="check.url" target="_blank" rel="noopener noreferrer" class="mt-1 inline-flex max-w-full items-center gap-1.5 font-mono text-xs text-muted-foreground hover:text-foreground">
      <span class="truncate">{{ check.url }}</span>
      <ExternalLink class="size-3 shrink-0" />
    </a>
    <p class="mt-1 text-xs text-muted-foreground">
      Checked {{ formatInterval(check.intervalSeconds) }}, {{ check.timeoutSeconds }} s to answer<template v-if="check.lastCheckedAt">
        · last checked {{ timeAgo(new Date(check.lastCheckedAt)) }}
      </template>
    </p>

    <div v-if="check.last && (check.last.error || check.last.services)" class="mt-5 grid gap-3 rounded-md border px-4 py-3">
      <p v-if="check.last.error" class="font-mono text-[13px]" :class="check.last.status === 'down' ? 'text-level-error' : 'text-level-warn'">
        {{ check.last.error }}
      </p>
      <ul v-if="check.last.services" class="flex flex-wrap gap-x-5 gap-y-1.5 text-sm" aria-label="Services">
        <li v-for="(status, name) in check.last.services" :key="name" class="inline-flex items-center gap-2">
          <span class="size-2 rounded-full" :class="SERVICE_TONE[status] ?? 'bg-muted-foreground'" />
          <span class="font-mono text-[13px]">{{ name }}</span>
          <span class="text-muted-foreground">{{ status }}</span>
        </li>
      </ul>
    </div>

    <dl class="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
      <div v-for="m in metrics" :key="m.label">
        <dt class="text-xs text-muted-foreground">
          {{ m.label }}
        </dt>
        <dd class="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
          {{ m.value }}
        </dd>
      </div>
    </dl>

    <section class="mt-8" aria-label="Last 30 days">
      <UptimeDays :days="check.days" size="md" />
      <div class="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
        <span>30 days ago</span>
        <span>Today</span>
      </div>
    </section>

    <p v-if="detail.isPending.value" class="mt-8 text-sm text-muted-foreground">
      Loading…
    </p>
    <p v-else-if="detail.isError.value" class="mt-8 text-sm text-destructive">
      The check's history couldn't be loaded: {{ detail.error.value?.message }}.
    </p>
    <template v-else-if="detail.data.value">
      <ResponseChart class="mt-8" :responses="detail.data.value.responses" :bucket-minutes="detail.data.value.bucketMinutes" />

      <section class="mt-10" aria-labelledby="incidents-title">
        <h2 id="incidents-title" class="text-sm font-semibold">
          Incidents
        </h2>
        <p v-if="!detail.data.value.incidents.length" class="mt-2 text-sm text-muted-foreground">
          None recorded. An incident starts after two failed or degraded answers in a row.
        </p>
        <ul v-else class="mt-3 divide-y rounded-md border">
          <li v-for="incident in detail.data.value.incidents" :key="incident.id" class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-3 px-3 py-2.5 text-sm">
            <span class="size-2 translate-y-[-1px] rounded-full" :class="incident.status === 'down' ? 'bg-level-error' : 'bg-level-warn'" />
            <span class="min-w-0">
              <span class="font-medium">{{ incident.status === 'down' ? 'Down' : 'Degraded' }}</span>
              <span class="text-muted-foreground"> · {{ formatShort(new Date(incident.startedAt)) }}</span>
              <span v-if="incident.error" class="block truncate font-mono text-xs text-muted-foreground">{{ incident.error }}</span>
            </span>
            <span class="text-xs whitespace-nowrap tabular-nums" :class="incident.endedAt ? 'text-muted-foreground' : 'font-medium text-level-error'">
              {{ incident.endedAt ? formatDuration(new Date(incident.endedAt).getTime() - new Date(incident.startedAt).getTime()) : 'ongoing' }}
            </span>
          </li>
        </ul>
      </section>
    </template>
  </article>
</template>
