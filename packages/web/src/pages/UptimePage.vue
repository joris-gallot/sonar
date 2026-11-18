<script setup lang="ts">
import { ArrowLeft } from '@lucide/vue'
import { computed, useTemplateRef } from 'vue'
import { RouterLink } from 'vue-router'
import AppHeader from '@/components/AppHeader.vue'
import CheckDetail from '@/components/uptime/CheckDetail.vue'
import { formatUptime, STATE_DOT, STATE_LABEL, STATE_ORDER } from '@/components/uptime/format'
import UptimeDays from '@/components/uptime/UptimeDays.vue'
import { useScrollTopOn } from '@/composables/useScrollTopOn'
import { useUptimeChecks } from '@/composables/useUptime'

const props = defineProps<{ id?: string }>()

const list = useUptimeChecks()
const checks = computed(() => [...(list.data.value ?? [])].sort((a, b) => STATE_ORDER[a.status] - STATE_ORDER[b.status] || a.name.localeCompare(b.name)))
const selectedId = computed(() => props.id ? Number(props.id) : undefined)
useScrollTopOn(useTemplateRef<HTMLElement>('detail'), selectedId)
const selected = computed(() => checks.value.find(c => c.id === selectedId.value))

const counts = computed(() => {
  const by = { up: 0, degraded: 0, down: 0, pending: 0 }
  for (const c of checks.value)
    by[c.status]++
  return by
})
const headline = computed(() => {
  const { down, degraded } = counts.value
  if (down)
    return `${down} down${degraded ? `, ${degraded} degraded` : ''}`
  if (degraded)
    return `${degraded} degraded`
  return checks.value.length ? 'All up' : ''
})
</script>

<template>
  <div class="flex min-h-svh flex-col lg:h-svh">
    <header class="border-b bg-background pb-3">
      <AppHeader />
    </header>

    <main class="grid w-full flex-1 lg:min-h-0 lg:grid-cols-[26rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
      <section aria-labelledby="uptime-title" class="px-4 py-6 sm:px-6 lg:border-r lg:overflow-y-auto" :class="selectedId !== undefined && 'hidden lg:block'">
        <div class="flex items-baseline justify-between gap-3">
          <h1 id="uptime-title" class="text-lg font-semibold tracking-tight">
            Uptime
          </h1>
          <p v-if="headline" class="text-sm" :class="counts.down ? 'font-medium text-level-error' : counts.degraded ? 'text-level-warn' : 'text-muted-foreground'">
            {{ headline }}
          </p>
        </div>

        <p v-if="list.isPending.value" class="mt-6 text-sm text-muted-foreground">
          Loading checks…
        </p>
        <p v-else-if="list.isError.value" class="mt-6 text-sm text-destructive">
          Checks couldn't be loaded: {{ list.error.value?.message }}.
        </p>
        <p v-else-if="checks.length === 0" class="mt-6 text-sm text-muted-foreground">
          No checks yet. Add your apps' <span class="font-mono text-xs">/healthcheck</span> URLs and your websites in
          <RouterLink to="/settings" class="underline underline-offset-2 hover:text-foreground">
            Settings
          </RouterLink>, and sonar will request them every minute.
        </p>
        <ul v-else class="-mx-2 mt-4 grid gap-px">
          <li v-for="check in checks" :key="check.id">
            <RouterLink
              :to="`/uptime/${check.id}`"
              class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-2.5 rounded-md px-2 py-2.5 hover:bg-muted/60"
              :class="check.id === selectedId && 'bg-muted'"
              :aria-current="check.id === selectedId ? 'page' : undefined"
            >
              <span class="size-2 translate-y-[-1px] rounded-full" :class="STATE_DOT[check.status]" :aria-label="STATE_LABEL[check.status]" />
              <span class="truncate text-sm font-medium">{{ check.name }}</span>
              <span class="text-sm tabular-nums" :class="check.status === 'down' ? 'text-level-error' : 'text-muted-foreground'">{{ formatUptime(check.uptime24h) }}</span>
              <span class="col-start-2 col-end-4 flex gap-3 text-xs text-muted-foreground">
                <span class="min-w-0 truncate font-mono">{{ check.url.replace(/^https?:\/\//, '') }}</span>
                <span v-if="check.status !== 'down' && check.last?.responseMs" class="ml-auto shrink-0 tabular-nums">{{ check.last.responseMs }} ms</span>
                <span v-else-if="check.last?.error" class="ml-auto shrink-0 truncate" :class="check.status === 'down' ? 'text-level-error' : ''">{{ check.last.error }}</span>
              </span>
              <UptimeDays class="col-start-2 col-end-4 mt-2" :days="check.days" />
            </RouterLink>
          </li>
        </ul>
      </section>

      <section ref="detail" class="min-w-0 px-4 py-6 sm:px-6 lg:overflow-y-auto lg:px-10" :class="selectedId === undefined && 'hidden lg:block'">
        <div class="max-w-4xl">
          <RouterLink to="/uptime" class="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground lg:hidden">
            <ArrowLeft class="size-3.5" />
            Uptime
          </RouterLink>
          <CheckDetail v-if="selected" :key="selected.id" :check="selected" />
          <p v-else-if="selectedId !== undefined && list.isPending.value" class="text-sm text-muted-foreground">
            Loading…
          </p>
          <p v-else-if="selectedId !== undefined" class="pt-10 text-sm text-muted-foreground">
            This check doesn't exist anymore.
          </p>
          <p v-else-if="checks.length" class="pt-10 text-sm text-muted-foreground">
            Pick a check to see its answer times and incidents.
          </p>
        </div>
      </section>
    </main>
  </div>
</template>
