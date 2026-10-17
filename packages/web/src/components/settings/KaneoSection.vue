<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useKaneoSettings, useRemoveKaneo, useSaveKaneo } from '@/composables/useInbox'

const settings = useKaneoSettings()
const saveKaneo = useSaveKaneo()
const removeKaneo = useRemoveKaneo()

const url = ref('')
const apiKey = ref('')
const workspaceId = ref('')
const message = ref<{ tone: 'ok' | 'error', text: string }>()

watch(() => settings.data.value, (data) => {
  url.value = data?.configured ? data.url : ''
  workspaceId.value = data?.configured ? data.workspaceId : ''
}, { immediate: true })

const configured = computed(() => settings.data.value?.configured === true)
const keyHint = computed(() => settings.data.value?.configured ? settings.data.value.apiKeyHint : undefined)

async function save(): Promise<void> {
  message.value = undefined
  try {
    await saveKaneo.mutateAsync({ url: url.value.trim(), workspaceId: workspaceId.value.trim(), ...(apiKey.value.trim() && { apiKey: apiKey.value.trim() }) })
    apiKey.value = ''
    message.value = { tone: 'ok', text: 'Connected. Inbox items can now become Kaneo tasks.' }
  }
  catch (err) {
    message.value = { tone: 'error', text: err instanceof Error ? err.message : String(err) }
  }
}

async function remove(): Promise<void> {
  message.value = undefined
  await removeKaneo.mutateAsync().catch((err: unknown) => {
    message.value = { tone: 'error', text: err instanceof Error ? err.message : String(err) }
  })
  apiKey.value = ''
}
</script>

<template>
  <section aria-labelledby="kaneo-title">
    <h2 id="kaneo-title" class="text-sm font-semibold">
      Kaneo
    </h2>
    <p class="mt-1 text-sm text-muted-foreground">
      Where inbox items go when they need real work. Create an API key in Kaneo's settings; the workspace id is in its URLs
      (<span class="font-mono text-xs">/dashboard/workspace/&lt;id&gt;</span>).
    </p>

    <form class="mt-5 grid gap-4" @submit.prevent="save">
      <div class="grid gap-1.5">
        <Label for="kaneo-url">URL</Label>
        <Input id="kaneo-url" v-model="url" type="url" autocomplete="off" class="font-mono" placeholder="https://kaneo.example.com" required />
      </div>
      <div class="grid gap-1.5">
        <Label for="kaneo-key">API key</Label>
        <Input
          id="kaneo-key"
          v-model="apiKey"
          type="password"
          autocomplete="off"
          class="font-mono"
          :placeholder="keyHint ? `Saved (${keyHint}), leave empty to keep it` : ''"
          :required="!configured"
        />
      </div>
      <div class="grid gap-1.5">
        <Label for="kaneo-workspace">Workspace id</Label>
        <Input id="kaneo-workspace" v-model="workspaceId" autocomplete="off" class="font-mono" required />
      </div>

      <p v-if="message" class="text-sm" :class="message.tone === 'ok' ? 'text-sonar' : 'text-destructive'" role="status">
        {{ message.text }}
      </p>

      <div class="flex flex-wrap gap-2">
        <Button type="submit" :disabled="saveKaneo.isPending.value">
          {{ saveKaneo.isPending.value ? 'Checking…' : 'Save' }}
        </Button>
        <Button v-if="configured" type="button" variant="ghost" class="sm:ml-auto" @click="remove">
          Disconnect Kaneo
        </Button>
      </div>
    </form>
  </section>
</template>
