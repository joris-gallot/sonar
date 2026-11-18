<script setup lang="ts">
import type { IssueFilters } from '@/composables/useErrors'
import { ArrowLeft, Search } from '@lucide/vue'
import { useDebounceFn } from '@vueuse/core'
import { computed, ref, useTemplateRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import AppHeader from '@/components/AppHeader.vue'
import IssueDetail from '@/components/errors/IssueDetail.vue'
import FacetSelect from '@/components/logs/FacetSelect.vue'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useErrorProjects } from '@/composables/useErrorProjects'
import { useIssues } from '@/composables/useErrors'
import { useScrollTopOn } from '@/composables/useScrollTopOn'
import { timeAgo } from '@/lib/format'

const props = defineProps<{ id?: string }>()

const route = useRoute()
const router = useRouter()

const STATUSES = ['unresolved', 'resolved', 'ignored', 'all'] as const
const STATUS_LABELS = { unresolved: 'Unresolved', resolved: 'Resolved', ignored: 'Ignored', all: 'All' }

const single = (value: unknown): string | undefined => (Array.isArray(value) ? value[0] : value) ?? undefined

// Filters live in the URL, like the logs explorer; "unresolved" is what needs attention, hence the default.
const filters = computed<IssueFilters>(() => {
  const status = single(route.query.status)
  return {
    status: STATUSES.find(s => s === status) ?? 'unresolved',
    projects: ([] as unknown[]).concat(route.query.project ?? []).filter((p): p is string => typeof p === 'string'),
    search: single(route.query.q) ?? '',
  }
})

function update(patch: Partial<IssueFilters>): void {
  const next = { ...filters.value, ...patch }
  void router.replace({
    query: {
      ...(next.status !== 'unresolved' && { status: next.status }),
      ...(next.projects.length && { project: next.projects }),
      ...(next.search && { q: next.search }),
    },
  })
}

// The URL names projects; the API takes their ids.
const projects = useErrorProjects()
const projectIds = computed(() => (projects.data.value ?? []).filter(p => filters.value.projects.includes(p.name)).map(p => p.id))

const list = useIssues(filters, projectIds)
const issues = computed(() => list.data.value?.issues ?? [])
const selectedId = computed(() => props.id ? Number(props.id) : undefined)
useScrollTopOn(useTemplateRef<HTMLElement>('detail'), selectedId)

const status = computed({
  get: () => filters.value.status,
  set: value => value && update({ status: value }),
})
const projectNames = computed({
  get: () => filters.value.projects,
  set: value => update({ projects: value }),
})

const search = ref(filters.value.search)
const commitSearch = useDebounceFn((value: string) => update({ search: value.trim() }), 300)
watch(search, value => commitSearch(value))

const LEVEL_DOT: Record<string, string> = { fatal: 'bg-level-fatal', error: 'bg-level-error', warning: 'bg-level-warn' }
const EMPTY = {
  unresolved: 'No unresolved errors. Errors your apps send through their Sentry SDK land here.',
  resolved: 'Nothing resolved yet.',
  ignored: 'Nothing ignored.',
  all: 'No errors yet. Create a project in Settings and put its DSN in an app\'s Sentry SDK.',
}
</script>

<template>
  <div class="flex min-h-svh flex-col lg:h-svh">
    <header class="border-b bg-background pb-3">
      <AppHeader />
    </header>

    <main class="grid w-full flex-1 lg:min-h-0 lg:grid-cols-[26rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
      <section aria-labelledby="errors-title" class="px-4 py-6 sm:px-6 lg:border-r lg:overflow-y-auto" :class="selectedId !== undefined && 'hidden lg:block'">
        <h1 id="errors-title" class="text-lg font-semibold tracking-tight">
          Errors
        </h1>

        <ToggleGroup v-model="status" type="single" variant="outline" size="sm" class="mt-4 w-full" aria-label="Status">
          <ToggleGroupItem v-for="s in STATUSES" :key="s" :value="s" class="flex-1 gap-1.5 text-xs">
            {{ STATUS_LABELS[s] }}
            <span v-if="s !== 'all' && list.data.value?.counts[s]" class="text-muted-foreground tabular-nums">{{ list.data.value.counts[s] }}</span>
          </ToggleGroupItem>
        </ToggleGroup>

        <div class="mt-2 flex flex-wrap gap-2">
          <div class="relative min-w-40 flex-1">
            <Search class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input v-model="search" type="search" placeholder="Search errors" class="h-8 pl-8 text-[13px]" aria-label="Search errors" />
          </div>
          <FacetSelect v-model="projectNames" label="projects" :options="(projects.data.value ?? []).map(p => p.name)" :loading="projects.isPending.value" empty-text="No projects yet. Create one in Settings." />
        </div>

        <p v-if="list.isPending.value" class="mt-6 text-sm text-muted-foreground">
          Loading errors…
        </p>
        <p v-else-if="list.isError.value" class="mt-6 text-sm text-destructive">
          Errors couldn't be loaded: {{ list.error.value?.message }}.
        </p>
        <p v-else-if="issues.length === 0" class="mt-6 text-sm text-muted-foreground">
          {{ !filters.projects.length && !filters.search ? EMPTY[filters.status] : 'Nothing matches these filters.' }}
        </p>
        <ul v-else class="-mx-2 mt-4 grid gap-px">
          <li v-for="issue in issues" :key="issue.id">
            <RouterLink
              :to="{ path: `/errors/${issue.id}`, query: route.query }"
              class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 rounded-md px-2 py-2.5 hover:bg-muted/60"
              :class="issue.id === selectedId && 'bg-muted'"
              :aria-current="issue.id === selectedId ? 'page' : undefined"
            >
              <span class="mt-1.5 size-2 rounded-full" :class="LEVEL_DOT[issue.level] ?? 'bg-muted-foreground'" :aria-label="issue.level" />
              <span class="line-clamp-2 font-mono text-[13px]" :class="issue.status === 'unresolved' && 'font-medium'">{{ issue.title }}</span>
              <span v-if="issue.culprit" class="col-start-2 truncate font-mono text-xs text-muted-foreground">{{ issue.culprit }}</span>
              <span class="col-start-2 mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
                <span>{{ issue.projectName }}</span>
                <span>{{ issue.count.toLocaleString() }} {{ issue.count === 1 ? 'event' : 'events' }}</span>
                <span>{{ timeAgo(new Date(issue.lastSeenAt)) }}</span>
                <span v-if="filters.status === 'all' && issue.status !== 'unresolved'" class="capitalize">{{ issue.status }}</span>
              </span>
            </RouterLink>
          </li>
        </ul>
      </section>

      <section ref="detail" class="min-w-0 px-4 py-6 sm:px-6 lg:overflow-y-auto lg:px-10" :class="selectedId === undefined && 'hidden lg:block'">
        <div class="max-w-4xl">
          <RouterLink :to="{ path: '/errors', query: route.query }" class="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground lg:hidden">
            <ArrowLeft class="size-3.5" />
            Errors
          </RouterLink>
          <IssueDetail v-if="selectedId !== undefined" :id="selectedId" />
          <p v-else-if="issues.length" class="pt-10 text-sm text-muted-foreground">
            Pick an error to see its stack trace.
          </p>
        </div>
      </section>
    </main>
  </div>
</template>
