<script setup lang="ts">
import type { AlertRule, AlertRuleInput } from '@/composables/useAlerts'
import { computed, ref, watch } from 'vue'
import FacetSelect from '@/components/logs/FacetSelect.vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useRecentFacets, useSaveRule } from '@/composables/useAlerts'
import { useHosts } from '@/composables/useServers'
import { LEVELS } from '@/lib/levels'
import { describeRule, emptyRule, metricRuleDefaults } from '@/lib/rules'

const props = defineProps<{
  // Edits this rule; otherwise creates one, starting from `initial`.
  rule?: AlertRule
  initial?: Partial<AlertRuleInput>
}>()

const emit = defineEmits<{
  saved: [rule: AlertRule]
}>()

const open = defineModel<boolean>('open', { required: true })

const LEVEL_OPTIONS = [{ value: 'any', label: 'Any level' }, ...LEVELS.filter(l => l.value >= 30).map(l => ({ value: String(l.value), label: `${l.name[0]!.toUpperCase()}${l.name.slice(1)} and above` }))]

const draft = ref<AlertRuleInput>(emptyRule())
const error = ref('')
const facets = useRecentFacets()
const servers = useHosts()
const hostOptions = computed(() => (servers.data.value ?? []).map(h => h.host))
const save = useSaveRule()

watch(open, (isOpen) => {
  if (!isOpen)
    return
  error.value = ''
  const base = props.rule ?? { ...emptyRule(), ...props.initial }
  draft.value = structuredClone({
    name: base.name,
    enabled: base.enabled,
    kind: base.kind,
    metric: base.metric ?? null,
    filters: { ...base.filters },
    threshold: base.threshold,
    windowMinutes: base.windowMinutes,
    cooldownMinutes: base.cooldownMinutes,
  })
}, { immediate: true })

const services = computed({
  get: () => draft.value.filters.services ?? [],
  set: (value) => {
    draft.value.filters.services = value.length ? value : undefined
  },
})

const hosts = computed({
  get: () => draft.value.filters.hosts ?? [],
  set: (value) => {
    draft.value.filters.hosts = value.length ? value : undefined
  },
})

const silenceService = computed({
  get: () => draft.value.filters.services?.[0] ?? '',
  set: (value) => {
    draft.value.filters.services = value ? [value] : undefined
  },
})

const minLevel = computed({
  get: () => draft.value.filters.minLevel === undefined ? 'any' : String(draft.value.filters.minLevel),
  set: (value) => {
    draft.value.filters.minLevel = value === 'any' ? undefined : Number(value)
  },
})

const kind = computed({
  get: () => draft.value.kind,
  set: (value) => {
    if (!value)
      return
    const from = draft.value.kind
    draft.value.kind = value
    if (value === 'metric') {
      Object.assign(draft.value, metricRuleDefaults())
      return
    }
    // Back to a log rule: its counting defaults, not the server alert's percentages.
    if (from === 'metric')
      Object.assign(draft.value, { ...emptyRule(), name: draft.value.name, enabled: draft.value.enabled, kind: value })
    draft.value.metric = null
    // A silence rule watches one service, whatever else the threshold version filtered on.
    if (value === 'silence')
      draft.value.filters = { services: draft.value.filters.services?.slice(0, 1) }
  },
})

const METRIC_OPTIONS = [
  { value: 'disk', label: 'Disk space' },
  { value: 'memory', label: 'Memory' },
  { value: 'cpu', label: 'CPU' },
  { value: 'silent', label: 'No metrics' },
] as const

const metric = computed({
  get: () => draft.value.metric ?? 'disk',
  set: (value) => {
    draft.value.metric = value
  },
})

const serviceOptions = computed(() => facets.data.value?.services ?? [])
const preview = computed(() => describeRule(draft.value))

async function submit(): Promise<void> {
  error.value = ''
  if (draft.value.kind === 'silence' && !draft.value.filters.services?.length) {
    error.value = 'Pick the service to watch.'
    return
  }
  const input = { ...draft.value, name: draft.value.name.trim() || preview.value }
  try {
    const saved = await save.mutateAsync({ id: props.rule?.id, input })
    emit('saved', saved)
    open.value = false
  }
  catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{{ rule ? 'Edit alert' : 'New alert' }}</DialogTitle>
        <DialogDescription>Alerts are sent to Telegram and kept in the history.</DialogDescription>
      </DialogHeader>

      <form id="rule-form" class="grid gap-5" @submit.prevent="submit">
        <ToggleGroup v-model="kind" type="single" variant="outline" class="w-full" aria-label="Alert type">
          <ToggleGroupItem value="threshold" class="flex-1">
            Too many logs
          </ToggleGroupItem>
          <ToggleGroupItem value="silence" class="flex-1">
            No logs
          </ToggleGroupItem>
          <ToggleGroupItem value="metric" class="flex-1">
            Server
          </ToggleGroupItem>
        </ToggleGroup>

        <template v-if="draft.kind === 'metric'">
          <div class="grid gap-2">
            <Label>What to watch</Label>
            <div class="flex flex-wrap gap-2">
              <Select v-model="metric">
                <SelectTrigger size="sm" class="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="option in METRIC_OPTIONS" :key="option.value" :value="option.value">
                    {{ option.label }}
                  </SelectItem>
                </SelectContent>
              </Select>
              <FacetSelect v-model="hosts" label="servers" :options="hostOptions" :loading="servers.isPending.value" empty-text="No server has sent metrics yet." />
            </div>
            <p class="text-xs text-muted-foreground">
              No server picked: every server, each alerting on its own.
            </p>
          </div>
          <div v-if="draft.metric === 'silent'" class="flex flex-wrap items-center gap-2 text-sm">
            Alert when a server sends no metrics for
            <Input v-model.number="draft.windowMinutes" type="number" min="1" max="1440" class="h-8 w-20" aria-label="Minutes without metrics" />
            min. You'll also get a message when it's back.
          </div>
          <div v-else class="flex flex-wrap items-center gap-2 text-sm">
            Alert when {{ draft.metric === 'cpu' ? 'CPU averages' : `${draft.metric === 'memory' ? 'memory' : 'disk'} stays` }} above
            <Input v-model.number="draft.threshold" type="number" min="1" max="100" class="h-8 w-20" aria-label="Threshold in percent" />
            % for
            <Input v-model.number="draft.windowMinutes" type="number" min="1" max="1440" class="h-8 w-20" aria-label="Minutes" />
            min. You'll also get a message when it's back under.
          </div>
          <div class="flex flex-wrap items-center gap-2 text-sm">
            Then wait
            <Input v-model.number="draft.cooldownMinutes" type="number" min="0" max="1440" class="h-8 w-20" aria-label="Cooldown in minutes" />
            min before alerting again for the same server.
          </div>
        </template>

        <template v-else-if="draft.kind === 'threshold'">
          <div class="grid gap-2">
            <Label>Logs to count</Label>
            <div class="flex flex-wrap gap-2">
              <FacetSelect v-model="services" label="services" :options="serviceOptions" :loading="facets.isPending.value" empty-text="No services have sent logs in the last 7 days." />
              <FacetSelect v-model="hosts" label="hosts" :options="facets.data.value?.hosts ?? []" :loading="facets.isPending.value" empty-text="No hosts have sent logs in the last 7 days." />
              <Select v-model="minLevel">
                <SelectTrigger size="sm" class="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="option in LEVEL_OPTIONS" :key="option.value" :value="option.value">
                    {{ option.label }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Input v-model="draft.filters.search" placeholder="Message contains (optional)" class="h-8 font-mono text-[13px]" />
          </div>

          <div class="flex flex-wrap items-center gap-2 text-sm">
            Alert when at least
            <Input v-model.number="draft.threshold" type="number" min="1" class="h-8 w-20" aria-label="Number of logs" />
            logs arrive within
            <Input v-model.number="draft.windowMinutes" type="number" min="1" max="1440" class="h-8 w-20" aria-label="Window in minutes" />
            min.
          </div>
          <div class="flex flex-wrap items-center gap-2 text-sm">
            Then wait
            <Input v-model.number="draft.cooldownMinutes" type="number" min="0" max="1440" class="h-8 w-20" aria-label="Cooldown in minutes" />
            min before alerting again.
          </div>
        </template>

        <template v-else>
          <div class="grid gap-2">
            <Label>Service to watch</Label>
            <Select v-model="silenceService">
              <SelectTrigger class="w-full">
                <SelectValue placeholder="Pick a service" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="service in serviceOptions" :key="service" :value="service" class="font-mono text-xs">
                  {{ service }}
                </SelectItem>
                <p v-if="serviceOptions.length === 0" class="px-2 py-4 text-center text-sm text-muted-foreground">
                  {{ facets.isPending.value ? 'Loading services…' : 'No services have sent logs in the last 7 days.' }}
                </p>
              </SelectContent>
            </Select>
          </div>
          <div class="flex flex-wrap items-center gap-2 text-sm">
            Alert when it sends no logs for
            <Input v-model.number="draft.windowMinutes" type="number" min="1" max="1440" class="h-8 w-20" aria-label="Minutes without logs" />
            min. You'll also get a message when it starts logging again.
          </div>
        </template>

        <div class="grid gap-1.5">
          <Label for="rule-name">Name</Label>
          <Input id="rule-name" v-model="draft.name" :placeholder="preview" />
        </div>

        <label class="flex items-center gap-2 text-sm">
          <Switch v-model="draft.enabled" />
          Enabled
        </label>

        <p v-if="error" class="text-sm text-destructive" role="alert">
          {{ error }}
        </p>
      </form>

      <DialogFooter>
        <Button variant="outline" @click="open = false">
          Cancel
        </Button>
        <Button type="submit" form="rule-form" :disabled="save.isPending.value">
          {{ rule ? 'Save changes' : 'Create alert' }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
