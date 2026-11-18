<script setup lang="ts">
import type { InboxFilters } from '@/composables/useInbox'
import { ArrowLeft } from '@lucide/vue'
import { computed, useTemplateRef } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import AppHeader from '@/components/AppHeader.vue'
import InboxDetail from '@/components/inbox/InboxDetail.vue'
import InboxKindIcon from '@/components/inbox/InboxKindIcon.vue'
import FacetSelect from '@/components/logs/FacetSelect.vue'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useInboxItems } from '@/composables/useInbox'
import { useScrollTopOn } from '@/composables/useScrollTopOn'
import { timeAgo } from '@/lib/format'

const props = defineProps<{ id?: string }>()

const route = useRoute()
const router = useRouter()

const STATUSES = ['new', 'handled', 'ignored', 'all'] as const
const KINDS = [{ value: 'all', label: 'All' }, { value: 'crash', label: 'Crashes' }, { value: 'feedback', label: 'Feedback' }] as const

const single = (value: unknown): string | undefined => (Array.isArray(value) ? value[0] : value) ?? undefined

// Filters live in the URL, like the logs explorer; "new" is the triage queue, hence the default.
const filters = computed<InboxFilters>(() => {
  const status = single(route.query.status)
  const kind = single(route.query.kind)
  return {
    status: STATUSES.find(s => s === status) ?? 'new',
    kind: KINDS.find(k => k.value === kind)?.value ?? 'all',
    apps: ([] as unknown[]).concat(route.query.app ?? []).filter((a): a is string => typeof a === 'string'),
  }
})

function update(patch: Partial<InboxFilters>): void {
  const next = { ...filters.value, ...patch }
  void router.replace({
    query: {
      ...(next.status !== 'new' && { status: next.status }),
      ...(next.kind !== 'all' && { kind: next.kind }),
      ...(next.apps.length && { app: next.apps }),
    },
  })
}

const list = useInboxItems(filters)
const items = computed(() => list.data.value?.items ?? [])
const selectedId = computed(() => props.id ? Number(props.id) : undefined)
useScrollTopOn(useTemplateRef<HTMLElement>('detail'), selectedId)

const status = computed({
  get: () => filters.value.status,
  set: value => value && update({ status: value }),
})
const kind = computed({
  get: () => filters.value.kind,
  set: value => value && update({ kind: value }),
})
const apps = computed({
  get: () => filters.value.apps,
  set: value => update({ apps: value }),
})

const STATUS_LABELS = { new: 'New', handled: 'Handled', ignored: 'Ignored', all: 'All' }
const EMPTY = { new: 'Nothing to triage. New feedback and crashes from your apps land here.', handled: 'Nothing handled yet.', ignored: 'Nothing ignored.', all: 'No feedback or crash reports yet.' }
</script>

<template>
  <div class="flex min-h-svh flex-col lg:h-svh">
    <header class="border-b bg-background pb-3">
      <AppHeader />
    </header>

    <main class="grid w-full flex-1 lg:min-h-0 lg:grid-cols-[24rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
      <section aria-labelledby="inbox-title" class="border-r-0 px-4 py-6 sm:px-6 lg:border-r lg:overflow-y-auto" :class="selectedId !== undefined && 'hidden lg:block'">
        <h1 id="inbox-title" class="text-lg font-semibold tracking-tight">
          Inbox
        </h1>

        <ToggleGroup v-model="status" type="single" variant="outline" size="sm" class="mt-4 w-full" aria-label="Status">
          <ToggleGroupItem v-for="s in STATUSES" :key="s" :value="s" class="flex-1 gap-1.5 text-xs">
            {{ STATUS_LABELS[s] }}
            <span v-if="s !== 'all' && list.data.value?.counts[s]" class="text-muted-foreground tabular-nums">{{ list.data.value.counts[s] }}</span>
          </ToggleGroupItem>
        </ToggleGroup>

        <div class="mt-2 flex flex-wrap gap-2">
          <ToggleGroup v-model="kind" type="single" variant="outline" size="sm" aria-label="Kind">
            <ToggleGroupItem v-for="k in KINDS" :key="k.value" :value="k.value" class="px-2.5 text-xs">
              {{ k.label }}
            </ToggleGroupItem>
          </ToggleGroup>
          <FacetSelect v-model="apps" label="apps" :options="list.data.value?.apps ?? []" :loading="list.isPending.value" empty-text="No app has sent anything yet." />
        </div>

        <p v-if="list.isPending.value" class="mt-6 text-sm text-muted-foreground">
          Loading the inbox…
        </p>
        <p v-else-if="list.isError.value" class="mt-6 text-sm text-destructive">
          The inbox couldn't be loaded: {{ list.error.value?.message }}.
        </p>
        <p v-else-if="items.length === 0" class="mt-6 text-sm text-muted-foreground">
          {{ filters.kind === 'all' && !filters.apps.length ? EMPTY[filters.status] : 'Nothing matches these filters.' }}
        </p>
        <ul v-else class="-mx-2 mt-4 grid gap-px">
          <li v-for="item in items" :key="item.id">
            <RouterLink
              :to="{ path: `/inbox/${item.id}`, query: route.query }"
              class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 rounded-md px-2 py-2.5 hover:bg-muted/60"
              :class="item.id === selectedId && 'bg-muted'"
              :aria-current="item.id === selectedId ? 'page' : undefined"
            >
              <InboxKindIcon :kind="item.kind" class="mt-0.5 size-4" />
              <span class="line-clamp-2 text-sm" :class="[item.kind === 'crash' && 'font-mono text-[13px]', item.status === 'new' && 'font-medium']">{{ item.title }}</span>
              <span class="col-start-2 mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
                <span>{{ item.app }}</span>
                <span v-if="item.count > 1">{{ item.count.toLocaleString() }} times</span>
                <span>{{ timeAgo(new Date(item.lastSeenAt)) }}</span>
                <span v-if="item.kaneoTask">In Kaneo</span>
                <span v-if="filters.status === 'all' && item.status !== 'new'" class="capitalize">{{ item.status }}</span>
              </span>
            </RouterLink>
          </li>
        </ul>
      </section>

      <section ref="detail" class="min-w-0 px-4 py-6 sm:px-6 lg:overflow-y-auto lg:px-10" :class="selectedId === undefined && 'hidden lg:block'">
        <div class="max-w-4xl">
          <RouterLink :to="{ path: '/inbox', query: route.query }" class="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground lg:hidden">
            <ArrowLeft class="size-3.5" />
            Inbox
          </RouterLink>
          <InboxDetail v-if="selectedId !== undefined" :id="selectedId" />
          <p v-else-if="items.length" class="pt-10 text-sm text-muted-foreground">
            Pick an item to see the full report.
          </p>
        </div>
      </section>
    </main>
  </div>
</template>
