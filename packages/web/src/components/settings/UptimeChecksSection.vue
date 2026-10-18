<script setup lang="ts">
import type { UptimeCheck } from '@/composables/useUptime'
import { Trash2 } from '@lucide/vue'
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatInterval } from '@/components/uptime/format'
import { useCreateCheck, useDeleteCheck, useUptimeChecks } from '@/composables/useUptime'

const checks = useUptimeChecks()
const createCheck = useCreateCheck()
const deleteCheck = useDeleteCheck()

const name = ref('')
const url = ref('')
const intervalSeconds = ref(60)
const timeoutSeconds = ref(10)
const error = ref('')

async function create(): Promise<void> {
  error.value = ''
  try {
    await createCheck.mutateAsync({ name: name.value.trim(), url: url.value.trim(), intervalSeconds: intervalSeconds.value, timeoutSeconds: timeoutSeconds.value })
    name.value = ''
    url.value = ''
  }
  catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

function remove(check: UptimeCheck): void {
  // eslint-disable-next-line no-alert -- a native confirm is enough for a single-user tool
  if (window.confirm(`Delete “${check.name}” and its history?`))
    deleteCheck.mutate(check.id)
}
</script>

<template>
  <section aria-labelledby="uptime-title">
    <h2 id="uptime-title" class="text-sm font-semibold">
      Uptime checks
    </h2>
    <p class="mt-1 text-sm text-muted-foreground">
      URLs sonar requests on a schedule, from the outside like a visitor. Up on a 2xx answer in time. A healthcheck answering
      <span class="font-mono text-xs">{ status, services }</span> can also report itself degraded, with the state of each service.
      Telegram hears about it after two failures in a row, and again when it's back.
    </p>

    <form class="mt-5 grid gap-3" @submit.prevent="create">
      <div class="grid gap-3 sm:grid-cols-2">
        <div class="grid gap-1.5">
          <Label for="check-name">Name</Label>
          <Input id="check-name" v-model="name" autocomplete="off" placeholder="reviu-backend" required />
        </div>
        <div class="grid gap-1.5">
          <Label for="check-url">URL</Label>
          <Input id="check-url" v-model="url" type="url" autocomplete="off" placeholder="https://api.reviu.dev/healthcheck" required />
        </div>
      </div>
      <div class="grid grid-cols-2 gap-3 sm:w-1/2 sm:pr-1.5">
        <div class="grid gap-1.5">
          <Label for="check-interval">Every <span class="font-normal text-muted-foreground">(seconds)</span></Label>
          <Input id="check-interval" v-model.number="intervalSeconds" type="number" min="30" max="3600" required />
        </div>
        <div class="grid gap-1.5">
          <Label for="check-timeout">Timeout <span class="font-normal text-muted-foreground">(seconds)</span></Label>
          <Input id="check-timeout" v-model.number="timeoutSeconds" type="number" min="1" max="60" required />
        </div>
      </div>
      <p v-if="error" class="text-sm text-destructive">
        {{ error }}
      </p>
      <div>
        <Button type="submit" :disabled="createCheck.isPending.value">
          Add check
        </Button>
      </div>
    </form>

    <p v-if="checks.isPending.value" class="mt-5 text-sm text-muted-foreground">
      Loading checks…
    </p>
    <p v-else-if="!checks.data.value?.length" class="mt-5 text-sm text-muted-foreground">
      No checks yet.
    </p>
    <ul v-else class="mt-5 divide-y rounded-md border">
      <li v-for="check in checks.data.value" :key="check.id" class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2.5">
        <div class="min-w-0">
          <p class="truncate text-sm font-medium">
            {{ check.name }}
          </p>
          <p class="truncate font-mono text-xs text-muted-foreground">
            {{ check.url }}
          </p>
        </div>
        <div class="flex items-center gap-2">
          <span class="text-xs whitespace-nowrap text-muted-foreground tabular-nums">{{ formatInterval(check.intervalSeconds) }}</span>
          <Button variant="ghost" size="icon" class="size-8" :aria-label="`Delete ${check.name}`" title="Delete" @click="remove(check)">
            <Trash2 class="size-3.5" />
          </Button>
        </div>
      </li>
    </ul>
  </section>
</template>
