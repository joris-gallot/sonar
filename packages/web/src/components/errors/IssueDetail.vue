<script setup lang="ts">
import type { IssueStatus } from '@/composables/useErrors'
import { Check, EyeOff, RotateCcw, ScrollText } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useErrorEvent, useIssue, useSetIssueStatus } from '@/composables/useErrors'
import { plural, timeAgo } from '@/lib/format'
import { formatShort, formatTime } from '@/lib/time'
import IssueActivity from './IssueActivity.vue'
import { breadcrumbsOf, contextSummary, exceptionsOf, requestOf, tagsOf, userOf } from './sentry'
import StackTrace from './StackTrace.vue'

const props = defineProps<{ id: number }>()

const detail = useIssue(() => props.id)
const setStatus = useSetIssueStatus()

const issue = computed(() => detail.data.value?.issue)
const events = computed(() => detail.data.value?.events ?? [])

// Latest event unless the reader picks an older occurrence.
const eventKey = ref('latest')
watch(() => props.id, () => {
  eventKey.value = 'latest'
})
const pickedId = computed(() => eventKey.value === 'latest' ? undefined : Number(eventKey.value))
const picked = useErrorEvent(pickedId)
const event = computed(() => pickedId.value === undefined ? detail.data.value?.latest : picked.data.value)

const payload = computed(() => (event.value?.payload ?? {}) as Record<string, unknown>)
const exceptions = computed(() => exceptionsOf(payload.value))
const tags = computed(() => tagsOf(payload.value))
const contexts = computed(() => contextSummary(payload.value))
const breadcrumbs = computed(() => breadcrumbsOf(payload.value).slice(-30).reverse())
const request = computed(() => requestOf(payload.value))
const user = computed(() => userOf(payload.value))
const raw = computed(() => JSON.stringify(payload.value, null, 2))

const facts = computed(() => {
  const e = event.value
  if (!e)
    return []
  return [
    { label: 'Release', value: e.release },
    { label: 'Environment', value: e.environment },
    { label: 'Transaction', value: e.transaction },
    { label: 'Request', value: request.value && [request.value.method, request.value.url].filter(Boolean).join(' ') },
    { label: 'User', value: user.value },
    ...contexts.value,
    { label: 'Received', value: formatShort(new Date(e.receivedAt)) },
  ].filter((f): f is { label: string, value: string } => !!f.value)
})

// Explorer view of the request's logs, ±15 min around the event.
const requestLogsUrl = computed(() => {
  const e = event.value
  if (!e?.requestId)
    return undefined
  const at = new Date(e.receivedAt).getTime()
  return { path: '/', query: { request: e.requestId, from: new Date(at - 15 * 60_000).toISOString(), to: new Date(at + 15 * 60_000).toISOString() } }
})

const LEVEL_DOT: Record<string, string> = { fatal: 'bg-level-fatal', error: 'bg-level-error', warning: 'bg-level-warn' }

function move(status: IssueStatus): void {
  setStatus.mutate({ id: props.id, status })
}
</script>

<template>
  <p v-if="detail.isPending.value" class="text-sm text-muted-foreground">
    Loading…
  </p>
  <p v-else-if="detail.isError.value" class="text-sm text-destructive">
    This issue couldn't be loaded: {{ detail.error.value?.message }}.
  </p>
  <article v-else-if="issue" :aria-labelledby="`issue-${issue.id}`">
    <p class="flex items-center gap-2 text-sm text-muted-foreground">
      <span class="size-2 rounded-full" :class="LEVEL_DOT[issue.level] ?? 'bg-muted-foreground'" />
      <span class="capitalize">{{ issue.level }}</span> in <span class="font-medium text-foreground">{{ issue.projectName }}</span>
    </p>
    <h1 :id="`issue-${issue.id}`" class="mt-2 font-mono text-base font-medium break-words">
      {{ issue.title }}
    </h1>
    <p v-if="issue.culprit" class="mt-1 font-mono text-[13px] break-all text-muted-foreground">
      in {{ issue.culprit }}
    </p>

    <div class="mt-5 grid gap-4 sm:grid-cols-[minmax(0,1fr)_16rem] sm:items-end">
      <p class="text-sm text-muted-foreground tabular-nums">
        <span class="text-foreground">{{ plural(issue.count, 'event') }}</span>,
        first {{ timeAgo(new Date(issue.firstSeenAt)) }}, last {{ timeAgo(new Date(issue.lastSeenAt)) }}{{ issue.releases.length ? `, in ${issue.releases.join(', ')}` : '' }}.
      </p>
      <IssueActivity :daily="detail.data.value?.daily ?? []" />
    </div>

    <div class="mt-5 flex flex-wrap items-center gap-2">
      <template v-if="issue.status === 'unresolved'">
        <Button size="sm" class="gap-1.5" :disabled="setStatus.isPending.value" @click="move('resolved')">
          <Check class="size-3.5" />
          Resolve
        </Button>
        <Button size="sm" variant="outline" class="gap-1.5" :disabled="setStatus.isPending.value" @click="move('ignored')">
          <EyeOff class="size-3.5" />
          Ignore
        </Button>
      </template>
      <template v-else>
        <span class="text-sm text-muted-foreground">{{ issue.status === 'resolved' ? `Resolved ${issue.resolvedAt ? timeAgo(new Date(issue.resolvedAt)) : ''}` : 'Ignored' }}.</span>
        <Button size="sm" variant="outline" class="gap-1.5" :disabled="setStatus.isPending.value" @click="move('unresolved')">
          <RotateCcw class="size-3.5" />
          Reopen
        </Button>
      </template>
      <Button v-if="requestLogsUrl" as-child size="sm" variant="outline" class="gap-1.5">
        <RouterLink :to="requestLogsUrl">
          <ScrollText class="size-3.5" />
          Logs of this request
        </RouterLink>
      </Button>
    </div>
    <p v-if="issue.status === 'resolved'" class="mt-2 text-xs text-muted-foreground">
      If it happens again, it reopens and you're notified.
    </p>
    <p v-else-if="issue.status === 'ignored'" class="mt-2 text-xs text-muted-foreground">
      New events are counted but don't notify you.
    </p>

    <div v-if="events.length > 1" class="mt-6 flex flex-wrap items-center gap-2">
      <Select v-model="eventKey">
        <SelectTrigger size="sm" class="w-64" aria-label="Event">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="latest">
            Latest event
          </SelectItem>
          <SelectItem v-for="e in events.slice(1)" :key="e.id" :value="String(e.id)" class="tabular-nums">
            {{ formatShort(new Date(e.receivedAt)) }}{{ e.release ? `, ${e.release}` : '' }}
          </SelectItem>
        </SelectContent>
      </Select>
      <span v-if="issue.count > events.length" class="text-xs text-muted-foreground">The latest {{ events.length }} are listed.</span>
    </div>

    <p v-if="!event" class="mt-6 text-sm text-muted-foreground">
      Loading the event…
    </p>
    <template v-else>
      <div v-if="exceptions.length" class="mt-6 grid min-w-0 grid-cols-1 gap-6">
        <StackTrace v-for="(exception, i) in exceptions" :key="i" :exception="exception" :raised="i === 0" />
      </div>

      <dl v-if="facts.length" class="mt-6 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-sm">
        <template v-for="fact in facts" :key="fact.label">
          <dt class="text-muted-foreground">
            {{ fact.label }}
          </dt>
          <dd class="font-mono text-[13px] break-all">
            {{ fact.value }}
          </dd>
        </template>
      </dl>

      <section v-if="tags.length" aria-label="Tags" class="mt-6">
        <h2 class="text-sm font-semibold">
          Tags
        </h2>
        <ul class="mt-2 flex flex-wrap gap-1.5">
          <li v-for="[key, value] in tags" :key="key" class="rounded-md border px-2 py-0.5 font-mono text-xs">
            <span class="text-muted-foreground">{{ key }}</span> {{ value }}
          </li>
        </ul>
      </section>

      <details v-if="breadcrumbs.length" class="mt-6">
        <summary class="cursor-pointer text-sm font-semibold">
          Breadcrumbs <span class="font-normal text-muted-foreground">(latest first)</span>
        </summary>
        <ol class="mt-2 divide-y rounded-md border text-xs">
          <li v-for="(crumb, i) in breadcrumbs" :key="i" class="grid grid-cols-[5.5rem_7rem_minmax(0,1fr)] gap-2 px-3 py-1.5">
            <span class="font-mono text-muted-foreground tabular-nums">{{ crumb.time ? formatTime(new Date(crumb.time)) : '' }}</span>
            <span class="truncate text-muted-foreground">{{ crumb.category }}</span>
            <span class="font-mono break-words">{{ crumb.message }}</span>
          </li>
        </ol>
      </details>

      <details class="mt-4">
        <summary class="cursor-pointer text-sm font-semibold">
          Raw event
        </summary>
        <pre class="mt-2 max-h-[32rem] overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed">{{ raw }}</pre>
      </details>
    </template>
  </article>
</template>
