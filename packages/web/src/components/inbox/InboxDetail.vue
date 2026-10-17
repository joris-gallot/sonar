<script setup lang="ts">
import type { InboxReport, InboxStatus } from '@/composables/useInbox'
import { Check, EyeOff, RotateCcw, SquareArrowOutUpRight } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import InboxKindIcon from '@/components/inbox/InboxKindIcon.vue'
import KaneoTaskDialog from '@/components/inbox/KaneoTaskDialog.vue'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { isFeedback, useInboxItem, useSetInboxStatus } from '@/composables/useInbox'
import { timeAgo } from '@/lib/format'
import { formatShort } from '@/lib/time'

const props = defineProps<{ id: number }>()

const detail = useInboxItem(() => props.id)
const setStatus = useSetInboxStatus()
const kaneoOpen = ref(false)

const item = computed(() => detail.data.value?.item)
const reports = computed(() => detail.data.value?.reports ?? [])
// Latest report unless the reader picked an older occurrence.
const reportKey = ref('latest')
watch(() => props.id, () => {
  reportKey.value = 'latest'
})
const report = computed(() => reports.value.find(r => String(r.id) === reportKey.value) ?? reports.value[0])

const KNOWN = new Set(['type', 'title', 'description', 'message', 'location', 'backtrace', 'appVersion', 'os', 'osVersion', 'arch', 'happenedAt', 'userEmail', 'recentLogs', 'fingerprint'])

const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value : undefined

function facts(r: InboxReport): { label: string, value: string }[] {
  const p = r.payload
  const platform = [text(p.os), text(p.osVersion), text(p.arch)].filter(Boolean).join(' ')
  return [
    { label: 'Version', value: text(p.appVersion) },
    { label: 'Platform', value: platform || undefined },
    { label: 'Happened at', value: text(p.happenedAt) },
    { label: 'Received', value: formatShort(new Date(r.receivedAt)) },
    { label: 'From', value: text(p.userEmail) },
  ].filter((f): f is { label: string, value: string } => !!f.value)
}

const extra = computed(() => {
  const p = report.value?.payload ?? {}
  const rest = Object.fromEntries(Object.entries(p).filter(([key]) => !KNOWN.has(key)))
  return Object.keys(rest).length ? JSON.stringify(rest, null, 2) : undefined
})

const KIND_LABELS = { crash: 'Crash', bug: 'Bug report', feature: 'Feature request' }

function move(status: InboxStatus): void {
  setStatus.mutate({ id: props.id, status })
}
</script>

<template>
  <p v-if="detail.isPending.value" class="text-sm text-muted-foreground">
    Loading…
  </p>
  <p v-else-if="detail.isError.value" class="text-sm text-destructive">
    This item couldn't be loaded: {{ detail.error.value?.message }}.
  </p>
  <article v-else-if="item && report" :aria-labelledby="`inbox-item-${item.id}`">
    <p class="flex items-center gap-2 text-sm text-muted-foreground">
      <InboxKindIcon :kind="item.kind" class="size-4" />
      {{ KIND_LABELS[item.kind] }} from <span class="font-medium text-foreground">{{ item.app }}</span>
    </p>
    <h1 :id="`inbox-item-${item.id}`" class="mt-2 text-lg font-semibold tracking-tight break-words" :class="item.kind === 'crash' && 'font-mono text-base font-medium'">
      {{ item.kind === 'crash' ? report.payload.message : item.title }}
    </h1>
    <p v-if="text(report.payload.location)" class="mt-1 font-mono text-[13px] break-all text-muted-foreground">
      at {{ report.payload.location }}
    </p>

    <p v-if="item.kind === 'crash'" class="mt-3 text-sm text-muted-foreground tabular-nums">
      Seen <span class="text-foreground">{{ item.count.toLocaleString() }} {{ item.count === 1 ? 'time' : 'times' }}</span>,
      first {{ timeAgo(new Date(item.firstSeenAt)) }}, last {{ timeAgo(new Date(item.lastSeenAt)) }}{{ item.appVersions.length ? `, in ${item.appVersions.join(', ')}` : '' }}.
    </p>

    <div class="mt-5 flex flex-wrap items-center gap-2">
      <template v-if="item.status === 'new'">
        <Button size="sm" class="gap-1.5" :disabled="setStatus.isPending.value" @click="move('handled')">
          <Check class="size-3.5" />
          Mark handled
        </Button>
        <Button size="sm" variant="outline" class="gap-1.5" :disabled="setStatus.isPending.value" @click="move('ignored')">
          <EyeOff class="size-3.5" />
          Ignore
        </Button>
      </template>
      <template v-else>
        <span class="text-sm text-muted-foreground">{{ item.status === 'handled' ? 'Handled' : 'Ignored' }}.</span>
        <Button size="sm" variant="outline" class="gap-1.5" :disabled="setStatus.isPending.value" @click="move('new')">
          <RotateCcw class="size-3.5" />
          Back to new
        </Button>
      </template>
      <a v-if="item.kaneoTask" :href="item.kaneoTask.url" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 text-sm font-medium underline-offset-2 hover:underline sm:ml-auto">
        Open the Kaneo task
        <SquareArrowOutUpRight class="size-3.5" />
      </a>
      <Button v-else size="sm" variant="ghost" class="sm:ml-auto" @click="kaneoOpen = true">
        Create Kaneo task
      </Button>
    </div>
    <p v-if="item.kind === 'crash' && item.status === 'ignored'" class="mt-2 text-xs text-muted-foreground">
      New occurrences are counted but don't notify you.
    </p>
    <p v-else-if="item.kind === 'crash' && item.status === 'handled'" class="mt-2 text-xs text-muted-foreground">
      If it happens again, it comes back to new and you're notified.
    </p>

    <p v-if="isFeedback(item) && text(report.payload.description)" class="mt-6 text-sm leading-relaxed whitespace-pre-wrap">
      {{ report.payload.description }}
    </p>
    <p v-else-if="isFeedback(item)" class="mt-6 text-sm text-muted-foreground">
      No description.
    </p>

    <section v-if="item.kind === 'crash' && reports.length > 1" aria-label="Occurrences" class="mt-6 flex flex-wrap items-center gap-2">
      <Select v-model="reportKey">
        <SelectTrigger size="sm" class="w-60" aria-label="Occurrence">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="latest">
            Latest occurrence
          </SelectItem>
          <SelectItem v-for="r in reports.slice(1)" :key="r.id" :value="String(r.id)" class="tabular-nums">
            {{ formatShort(new Date(r.receivedAt)) }}{{ text(r.payload.appVersion) ? `, ${r.payload.appVersion}` : '' }}
          </SelectItem>
        </SelectContent>
      </Select>
      <span v-if="item.count > reports.length" class="text-xs text-muted-foreground">The latest {{ reports.length }} are shown.</span>
    </section>

    <dl class="mt-5 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-sm">
      <template v-for="fact in facts(report)" :key="fact.label">
        <dt class="text-muted-foreground">
          {{ fact.label }}
        </dt>
        <dd class="font-mono text-[13px] break-all">
          {{ fact.value }}
        </dd>
      </template>
    </dl>

    <details v-if="text(report.payload.backtrace)" open class="mt-6">
      <summary class="cursor-pointer text-sm font-semibold">
        Backtrace
      </summary>
      <pre class="mt-2 max-h-[28rem] overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed">{{ report.payload.backtrace }}</pre>
    </details>
    <details v-if="extra" class="mt-4">
      <summary class="cursor-pointer text-sm font-semibold">
        Context
      </summary>
      <pre class="mt-2 max-h-[28rem] overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed">{{ extra }}</pre>
    </details>
    <details v-if="text(report.payload.recentLogs)" class="mt-4">
      <summary class="cursor-pointer text-sm font-semibold">
        Recent logs
      </summary>
      <pre class="mt-2 max-h-[28rem] overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed">{{ report.payload.recentLogs }}</pre>
    </details>

    <KaneoTaskDialog v-model:open="kaneoOpen" :item="item" />
  </article>
</template>
