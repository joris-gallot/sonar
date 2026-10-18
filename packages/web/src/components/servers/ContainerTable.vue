<script setup lang="ts">
import type { ContainerRow } from '@/composables/useServers'
import { ScrollText } from '@lucide/vue'
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatBytes, formatPercent } from './format'
import Sparkline from './Sparkline.vue'

const props = defineProps<{ containers: ContainerRow[], host: string, memoryTotal: number | null, rangeMs: number }>()

const sort = ref<'memory' | 'cpu'>('memory')
const rows = computed(() => [...props.containers].sort((a, b) => (b[sort.value] ?? 0) - (a[sort.value] ?? 0)))
const peakCpu = computed(() => Math.max(0.01, ...props.containers.flatMap(c => c.history.map(h => h.cpu ?? 0))))

// The service's logs over the same range.
function logsLink(c: ContainerRow) {
  const now = Date.now()
  return { path: '/', query: { service: c.service ?? c.name, host: props.host, from: new Date(now - props.rangeMs).toISOString(), to: new Date(now).toISOString() } }
}
</script>

<template>
  <section aria-labelledby="containers-title">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id="containers-title" class="text-sm font-medium">
        Containers <span class="font-normal text-muted-foreground tabular-nums">{{ containers.length }}</span>
      </h2>
      <ToggleGroup v-model="sort" type="single" variant="outline" size="sm" aria-label="Sort containers by">
        <ToggleGroupItem value="memory" class="px-3 text-xs">
          Memory
        </ToggleGroupItem>
        <ToggleGroupItem value="cpu" class="px-3 text-xs">
          CPU
        </ToggleGroupItem>
      </ToggleGroup>
    </div>

    <p v-if="!containers.length" class="mt-3 text-sm text-muted-foreground">
      No container metrics from this server in the last few minutes.
    </p>
    <div v-else class="mt-3 overflow-hidden rounded-md border">
      <div class="hidden grid-cols-[minmax(0,1fr)_9rem_9rem_2rem] gap-x-4 border-b bg-muted/40 px-3 py-2 text-xs text-muted-foreground md:grid">
        <span>Container</span>
        <span>CPU</span>
        <span>Memory</span>
        <span class="sr-only">Logs</span>
      </div>
      <ul class="divide-y">
        <li v-for="c in rows" :key="c.containerId" class="grid grid-cols-2 items-center gap-x-4 gap-y-1 px-3 py-2.5 md:grid-cols-[minmax(0,1fr)_9rem_9rem_2rem]">
          <div class="col-span-2 flex min-w-0 items-center gap-2 md:col-span-1">
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium">
                {{ c.service ?? c.name }}
              </p>
              <p class="truncate font-mono text-[11px] text-muted-foreground">
                {{ c.name }}
              </p>
            </div>
            <RouterLink :to="logsLink(c)" class="text-muted-foreground hover:text-foreground md:hidden" :aria-label="`Logs of ${c.service ?? c.name}`">
              <ScrollText class="size-4" />
            </RouterLink>
          </div>
          <div class="min-w-0">
            <p class="text-sm tabular-nums">
              {{ formatPercent(c.cpu) }}
            </p>
            <Sparkline :values="c.history.map(h => h.cpu)" :max="peakCpu" :label="`CPU of ${c.name}`" />
          </div>
          <div class="min-w-0">
            <p class="text-sm tabular-nums">
              {{ formatBytes(c.memory) }}
              <span v-if="memoryTotal && c.memory" class="text-xs text-muted-foreground">{{ formatPercent(c.memory / memoryTotal) }}</span>
            </p>
            <Sparkline :values="c.history.map(h => h.memory)" :label="`Memory of ${c.name}`" />
          </div>
          <RouterLink :to="logsLink(c)" class="hidden justify-self-end text-muted-foreground hover:text-foreground md:block" :aria-label="`Logs of ${c.service ?? c.name}`" title="Logs">
            <ScrollText class="size-4" />
          </RouterLink>
        </li>
      </ul>
    </div>
  </section>
</template>
