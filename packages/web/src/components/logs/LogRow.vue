<script setup lang="ts">
import type { LogEntry } from '@/lib/api'
import { Check, Copy } from '@lucide/vue'
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { LEVEL_TEXT, levelOf } from '@/lib/levels'
import { formatDay, formatTime } from '@/lib/time'

const props = defineProps<{
  entry: LogEntry
  showDay: boolean
}>()

const emit = defineEmits<{
  filterRequest: [requestId: string]
  filterService: [service: string]
}>()

const expanded = ref(false)
const copied = ref(false)

const level = computed(() => levelOf(props.entry.level))
const ts = computed(() => new Date(props.entry.ts))
const severe = computed(() => props.entry.level >= 50)

const details = computed(() => ({
  time: props.entry.ts,
  received: props.entry.receivedAt,
  level: `${level.value.name} (${props.entry.level})`,
  service: props.entry.service,
  host: props.entry.host,
}))

async function copy(): Promise<void> {
  await navigator.clipboard.writeText(JSON.stringify(props.entry, null, 2))
  copied.value = true
  setTimeout(() => (copied.value = false), 1500)
}
</script>

<template>
  <li class="border-b border-border/40" :class="severe && 'bg-level-error/[0.04]'">
    <button
      type="button"
      class="grid w-full grid-cols-[auto_3.5rem_minmax(0,1fr)] items-baseline gap-x-4 sm:grid-cols-[auto_3.5rem_minmax(0,11rem)_minmax(0,1fr)] px-4 py-1 text-left font-mono text-[12.5px] leading-5 hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none sm:px-6"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      <span class="whitespace-nowrap text-muted-foreground tabular-nums">
        <span v-if="showDay" class="mr-1.5">{{ formatDay(ts) }}</span>{{ formatTime(ts) }}
      </span>
      <span :class="LEVEL_TEXT[level.name]">{{ level.name }}</span>
      <span class="truncate text-muted-foreground" :title="entry.service">{{ entry.service }}</span>
      <!-- Below the metadata on narrow screens, its own column from sm up. -->
      <span class="col-span-full min-w-0 sm:col-span-1" :class="expanded ? 'whitespace-pre-wrap break-words' : 'truncate'">{{ entry.msg || '(empty message)' }}</span>
    </button>

    <div v-if="expanded" class="border-t border-border/60 bg-muted/30 px-4 py-3 sm:px-6">
      <dl class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-1 text-xs">
        <template v-for="(value, key) in details" :key="key">
          <dt class="text-muted-foreground capitalize">
            {{ key }}
          </dt>
          <dd class="font-mono">
            {{ value }}
          </dd>
        </template>
        <template v-if="entry.requestId">
          <dt class="text-muted-foreground">
            Request
          </dt>
          <dd class="font-mono">
            {{ entry.requestId }}
          </dd>
        </template>
      </dl>

      <pre v-if="Object.keys(entry.attrs).length" class="mt-3 max-h-96 overflow-auto rounded-md border bg-background p-3 font-mono text-xs leading-5">{{ JSON.stringify(entry.attrs, null, 2) }}</pre>

      <div class="mt-3 flex flex-wrap gap-2">
        <Button v-if="entry.requestId" size="sm" variant="outline" @click="emit('filterRequest', entry.requestId)">
          Show this request
        </Button>
        <Button size="sm" variant="outline" @click="emit('filterService', entry.service)">
          Only {{ entry.service }}
        </Button>
        <Button size="sm" variant="ghost" class="gap-1.5" @click="copy">
          <component :is="copied ? Check : Copy" class="size-3.5" />
          {{ copied ? 'Copied' : 'Copy JSON' }}
        </Button>
      </div>
    </div>
  </li>
</template>
