<script setup lang="ts">
import type { AlertRule } from '@/composables/useAlerts'
import { Pencil, Plus, Trash2 } from '@lucide/vue'
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import RuleDialog from '@/components/alerts/RuleDialog.vue'
import AppHeader from '@/components/AppHeader.vue'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useAlertEvents, useAlertRules, useDeleteRule, useSaveRule, useTelegramSettings } from '@/composables/useAlerts'
import { timeAgo } from '@/lib/format'
import { describeRule } from '@/lib/rules'
import { formatShort } from '@/lib/time'

const rules = useAlertRules()
const events = useAlertEvents()
const telegram = useTelegramSettings()
const saveRule = useSaveRule()
const deleteRule = useDeleteRule()

const dialogOpen = ref(false)
const editing = ref<AlertRule>()

function create(): void {
  editing.value = undefined
  dialogOpen.value = true
}

function edit(rule: AlertRule): void {
  editing.value = rule
  dialogOpen.value = true
}

function toggle(rule: AlertRule, enabled: boolean): void {
  const { name, kind, metric, filters, threshold, windowMinutes, cooldownMinutes } = rule
  saveRule.mutate({ id: rule.id, input: { name, kind, metric, filters, threshold, windowMinutes, cooldownMinutes, enabled } })
}

function remove(rule: AlertRule): void {
  // eslint-disable-next-line no-alert -- a native confirm is enough for a single-user tool
  if (window.confirm(`Delete the alert “${rule.name}”? Its history is kept.`))
    deleteRule.mutate(rule.id)
}

const EVENT_MARK = { threshold: 'bg-level-error', silence: 'bg-level-warn', metric: 'bg-level-error', recovery: 'bg-sonar' } as const
</script>

<template>
  <div class="flex min-h-svh flex-col">
    <header class="border-b bg-background pb-3">
      <AppHeader />
    </header>

    <main class="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
      <p v-if="telegram.data.value && !telegram.data.value.configured" class="mb-6 rounded-md border border-level-warn/40 bg-level-warn/10 px-3 py-2 text-sm">
        Alerts are recorded below but not sent anywhere yet.
        <RouterLink to="/settings" class="font-medium underline underline-offset-2">
          Connect Telegram
        </RouterLink>
      </p>

      <section aria-labelledby="rules-title">
        <div class="flex items-center justify-between gap-4">
          <h1 id="rules-title" class="text-lg font-semibold tracking-tight">
            Alerts
          </h1>
          <Button size="sm" class="gap-1.5" @click="create">
            <Plus class="size-3.5" />
            New alert
          </Button>
        </div>

        <p v-if="rules.isPending.value" class="mt-4 text-sm text-muted-foreground">
          Loading alerts…
        </p>
        <div v-else-if="!rules.data.value?.length" class="mt-4 text-sm">
          <p class="text-muted-foreground">
            No alerts yet. Create one here, on logs or on the servers' metrics, or from the logs: filter what matters, then use the bell next to Live.
          </p>
        </div>
        <ul v-else class="mt-4 divide-y border-y">
          <li v-for="rule in rules.data.value" :key="rule.id" class="flex items-center gap-4 py-3">
            <Switch :model-value="rule.enabled" :aria-label="`${rule.enabled ? 'Disable' : 'Enable'} ${rule.name}`" @update:model-value="toggle(rule, $event)" />
            <div class="min-w-0 flex-1" :class="!rule.enabled && 'opacity-60'">
              <p class="truncate text-sm font-medium">
                {{ rule.name }}
              </p>
              <p v-if="describeRule(rule) !== rule.name" class="truncate text-xs text-muted-foreground">
                {{ describeRule(rule) }}
              </p>
            </div>
            <span class="hidden text-xs text-muted-foreground tabular-nums sm:block">
              {{ rule.lastFiredAt ? `Fired ${timeAgo(new Date(rule.lastFiredAt))}` : 'Never fired' }}
            </span>
            <div class="flex">
              <Button variant="ghost" size="icon" class="size-8" :aria-label="`Edit ${rule.name}`" @click="edit(rule)">
                <Pencil class="size-3.5" />
              </Button>
              <Button variant="ghost" size="icon" class="size-8" :aria-label="`Delete ${rule.name}`" @click="remove(rule)">
                <Trash2 class="size-3.5" />
              </Button>
            </div>
          </li>
        </ul>
      </section>

      <section aria-labelledby="history-title" class="mt-12">
        <h2 id="history-title" class="text-sm font-semibold">
          History
        </h2>
        <p v-if="!events.data.value?.length" class="mt-3 text-sm text-muted-foreground">
          Nothing has fired yet.
        </p>
        <ol v-else class="mt-3 grid gap-px">
          <li v-for="event in events.data.value" :key="event.id" class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 py-2 text-sm sm:grid-cols-[auto_9rem_minmax(0,1fr)_auto]">
            <span class="mt-1.5 size-2 rounded-full" :class="EVENT_MARK[event.kind]" />
            <span class="text-xs text-muted-foreground tabular-nums sm:mt-0.5">{{ formatShort(new Date(event.firedAt)) }}</span>
            <span class="col-start-2 min-w-0 sm:col-start-auto">
              <span class="font-medium">{{ event.ruleName }}</span>
              <span class="text-muted-foreground">, {{ event.summary }}</span>
            </span>
            <span class="col-start-2 text-xs sm:col-start-auto sm:mt-0.5" :class="event.delivered ? 'text-muted-foreground' : 'text-destructive'" :title="event.error ?? undefined">
              {{ event.delivered ? 'Sent' : `Not sent: ${event.error}` }}
            </span>
          </li>
        </ol>
      </section>
    </main>

    <RuleDialog v-model:open="dialogOpen" :rule="editing" />
  </div>
</template>
