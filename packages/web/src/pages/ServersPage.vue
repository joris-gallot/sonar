<script setup lang="ts">
import type { ServerRangeKey } from '@/composables/useServers'
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppHeader from '@/components/AppHeader.vue'
import ContainerTable from '@/components/servers/ContainerTable.vue'
import { formatBytes, formatPercent, formatRate } from '@/components/servers/format'
import MetricChart from '@/components/servers/MetricChart.vue'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { SERVER_RANGES, STALE_MS, useHostDetail, useHosts } from '@/composables/useServers'
import { timeAgo } from '@/lib/format'

const route = useRoute()
const router = useRouter()
const single = (value: unknown): string | undefined => (Array.isArray(value) ? value[0] : value) ?? undefined

const hosts = useHosts()
const hostNames = computed(() => (hosts.data.value ?? []).map(h => h.host))
// The host and range live in the URL, like every other view.
const host = computed({
  get: () => single(route.query.host) ?? hostNames.value[0],
  set: value => value && void router.replace({ query: { ...route.query, host: value } }),
})
const range = computed<ServerRangeKey>({
  get: () => SERVER_RANGES.find(r => r.key === single(route.query.range))?.key ?? '24h',
  set: value => value && void router.replace({ query: { ...route.query, range: value } }),
})
const rangeMs = computed(() => SERVER_RANGES.find(r => r.key === range.value)!.ms)

const detail = useHostDetail(host, range)
const latest = computed(() => hosts.data.value?.find(h => h.host === host.value))
const silent = (ts: string) => Date.now() - new Date(ts).getTime() > STALE_MS

const series = computed(() => detail.data.value?.series ?? [])
const times = computed(() => series.value.map(p => p.ts))
const bounds = computed(() => {
  const to = new Date(detail.dataUpdatedAt.value || Date.now())
  return { from: new Date(to.getTime() - rangeMs.value), to }
})

const facts = computed(() => {
  const h = latest.value
  if (!h)
    return []
  return [
    { label: 'CPU', value: formatPercent(h.cpu), detail: h.cores ? `${h.cores} cores` : '' },
    { label: 'Memory', value: formatPercent(h.memoryUsed !== null && h.memoryTotal ? h.memoryUsed / h.memoryTotal : null), detail: `${formatBytes(h.memoryUsed)} of ${formatBytes(h.memoryTotal)}` },
    { label: 'Disk', value: formatPercent(h.diskUsed !== null && h.diskTotal ? h.diskUsed / h.diskTotal : null), detail: `${formatBytes(h.diskUsed, 0)} of ${formatBytes(h.diskTotal, 0)}` },
    { label: 'Load', value: h.load1?.toFixed(2) ?? '–', detail: h.load5 !== null && h.load15 !== null ? `${h.load5.toFixed(2)}, ${h.load15.toFixed(2)}` : '' },
    { label: 'Network', value: formatRate(h.netRx), detail: `${formatRate(h.netTx)} out` },
  ]
})

const memoryTotal = computed(() => latest.value?.memoryTotal ?? null)
const diskTotal = computed(() => latest.value?.diskTotal ?? null)
</script>

<template>
  <div class="flex min-h-svh flex-col">
    <header class="border-b bg-background pb-3">
      <AppHeader />
    </header>

    <main class="w-full flex-1 px-4 py-6 sm:px-6 lg:px-10">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-lg font-semibold tracking-tight">
          Servers
        </h1>
        <ToggleGroup v-model="range" type="single" variant="outline" size="sm" aria-label="Time range">
          <ToggleGroupItem v-for="r in SERVER_RANGES" :key="r.key" :value="r.key" class="px-2.5 text-xs">
            {{ r.key }}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <p v-if="hosts.isPending.value" class="mt-6 text-sm text-muted-foreground">
        Loading servers…
      </p>
      <p v-else-if="hosts.isError.value" class="mt-6 text-sm text-destructive">
        Servers couldn't be loaded: {{ hosts.error.value?.message }}.
      </p>
      <p v-else-if="!hostNames.length" class="mt-6 max-w-prose text-sm text-muted-foreground">
        No metrics yet. Vector sends them with the logs once its config has the <span class="font-mono text-xs">host_metrics</span> source
        (see <span class="font-mono text-xs">deploy/vector</span>): CPU, memory, disk and network of each VPS, and of each container.
      </p>
      <template v-else>
        <nav class="mt-4 flex gap-1 border-b" aria-label="Servers">
          <button
            v-for="h in hosts.data.value"
            :key="h.host"
            type="button"
            class="-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm"
            :class="h.host === host ? 'border-foreground font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'"
            :aria-current="h.host === host ? 'page' : undefined"
            @click="host = h.host"
          >
            <span class="size-2 rounded-full" :class="silent(h.ts) ? 'bg-level-error' : 'bg-sonar'" />
            {{ h.host }}
          </button>
        </nav>

        <p v-if="latest && silent(latest.ts)" class="mt-4 text-sm font-medium text-level-error">
          No metrics from {{ latest.host }} since {{ timeAgo(new Date(latest.ts)) }}: Vector or the server is down.
        </p>

        <dl class="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-5">
          <div v-for="f in facts" :key="f.label">
            <dt class="text-xs text-muted-foreground">
              {{ f.label }}
            </dt>
            <dd class="mt-1">
              <span class="text-2xl font-semibold tracking-tight tabular-nums">{{ f.value }}</span>
              <span class="block text-xs text-muted-foreground tabular-nums">{{ f.detail }}</span>
            </dd>
          </div>
        </dl>

        <p v-if="detail.isError.value" class="mt-8 text-sm text-destructive">
          The history couldn't be loaded: {{ detail.error.value?.message }}.
        </p>
        <div v-else class="mt-8 grid gap-x-10 gap-y-8 lg:grid-cols-2">
          <MetricChart title="CPU" :times="times" :from="bounds.from" :to="bounds.to" :max="1" :format="formatPercent" :series="[{ label: 'CPU', values: series.map(p => p.cpu), stroke: 'stroke-sonar', fill: 'fill-sonar/10' }]" />
          <MetricChart
            title="Memory"
            :times="times"
            :from="bounds.from"
            :to="bounds.to"
            :max="memoryTotal ?? undefined"
            :format="v => formatBytes(v)"
            :series="[{ label: 'Used', values: series.map(p => p.memoryUsed), stroke: 'stroke-sonar', fill: 'fill-sonar/10' }, { label: 'Swap', values: series.map(p => p.swapUsed), stroke: 'stroke-muted-foreground' }]"
          />
          <MetricChart
            title="Network"
            :times="times"
            :from="bounds.from"
            :to="bounds.to"
            :format="formatRate"
            :series="[{ label: 'In', values: series.map(p => p.netRx), stroke: 'stroke-sonar' }, { label: 'Out', values: series.map(p => p.netTx), stroke: 'stroke-muted-foreground' }]"
          />
          <MetricChart
            title="Disk I/O"
            :times="times"
            :from="bounds.from"
            :to="bounds.to"
            :format="formatRate"
            :series="[{ label: 'Read', values: series.map(p => p.diskRead), stroke: 'stroke-sonar' }, { label: 'Write', values: series.map(p => p.diskWrite), stroke: 'stroke-muted-foreground' }]"
          />
          <MetricChart title="Disk space" :times="times" :from="bounds.from" :to="bounds.to" :max="diskTotal ?? undefined" :format="v => formatBytes(v, 0)" :series="[{ label: 'Used', values: series.map(p => p.diskUsed), stroke: 'stroke-sonar', fill: 'fill-sonar/10' }]" />
          <MetricChart title="Load (1 min)" :times="times" :from="bounds.from" :to="bounds.to" :format="v => v.toFixed(2)" :series="[{ label: 'Load', values: series.map(p => p.load1), stroke: 'stroke-sonar' }]" />
        </div>

        <ContainerTable v-if="detail.data.value && host" class="mt-10" :containers="detail.data.value.containers" :host="host" :memory-total="memoryTotal" :range-ms="rangeMs" />
      </template>
    </main>
  </div>
</template>
