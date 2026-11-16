<script setup lang="ts">
import { Check, Copy, Pencil, Trash2 } from '@lucide/vue'
import { useClipboard } from '@vueuse/core'
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useApiKeys, useCreateApiKey, useRenameApiKey, useRevokeApiKey } from '@/composables/useApiKeys'
import { timeAgo } from '@/lib/format'

const keys = useApiKeys()
const createKey = useCreateApiKey()
const revokeKey = useRevokeApiKey()
const { copy, copied } = useClipboard({ legacy: true })
const { copy: copyCommand, copied: copiedCommand } = useClipboard({ legacy: true })
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone

function mcpCommand(key: string): string {
  return `claude mcp add --scope user --transport http sonar '${window.location.origin}/mcp?tz=${timeZone}' --header 'x-api-key: ${key}'`
}

const name = ref('')
// The full key is only returned on creation; it is never shown again.
const created = ref<{ name: string, key: string }>()
const error = ref('')

async function create(): Promise<void> {
  error.value = ''
  try {
    const key = await createKey.mutateAsync(name.value.trim())
    created.value = { name: key.name ?? name.value.trim(), key: key.key }
    name.value = ''
  }
  catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

const renaming = ref<{ id: string, name: string }>()
const renameError = ref('')
const renameKey = useRenameApiKey()

function startRename(id: string, keyName: string | null): void {
  renameError.value = ''
  renaming.value = { id, name: keyName ?? '' }
}

async function saveRename(): Promise<void> {
  const target = renaming.value
  if (!target)
    return
  const newName = target.name.trim()
  if (!newName) {
    renaming.value = undefined
    return
  }
  renameError.value = ''
  try {
    await renameKey.mutateAsync({ keyId: target.id, name: newName })
    renaming.value = undefined
  }
  catch (err) {
    renameError.value = err instanceof Error ? err.message : String(err)
  }
}

function revoke(id: string, keyName: string | null): void {
  // eslint-disable-next-line no-alert -- a native confirm is enough for a single-user tool
  if (window.confirm(`Revoke “${keyName ?? 'this key'}”? Agents using it lose access right away.`))
    revokeKey.mutate(id)
}
</script>

<template>
  <section aria-labelledby="api-keys-title">
    <h2 id="api-keys-title" class="text-sm font-semibold">
      API keys
    </h2>
    <p class="mt-1 text-sm text-muted-foreground">
      Let coding agents search your logs, inbox, errors, traffic, uptime and servers through sonar's MCP server (<span class="font-mono text-xs">/mcp</span>).
      Keys can read them, triage inbox items and issues, and upload source maps; they can't change alerts or settings.
    </p>

    <form class="mt-5 flex flex-wrap items-end gap-2" @submit.prevent="create">
      <div class="grid min-w-60 flex-1 gap-1.5">
        <Label for="api-key-name">Name</Label>
        <Input id="api-key-name" v-model="name" autocomplete="off" placeholder="Claude Code on my Mac" required />
      </div>
      <Button type="submit" :disabled="createKey.isPending.value">
        Create key
      </Button>
    </form>
    <p v-if="error" class="mt-2 text-sm text-destructive" role="alert">
      {{ error }}
    </p>

    <div v-if="created" class="mt-4 rounded-md border border-sonar/40 bg-sonar/5 p-3" role="status">
      <p class="text-sm">
        Key <span class="font-medium">{{ created.name }}</span> created. Copy it now: it won't be shown again.
      </p>
      <div class="mt-2 flex items-center gap-2">
        <code class="min-w-0 flex-1 truncate rounded bg-background px-2 py-1.5 font-mono text-xs">{{ created.key }}</code>
        <Button type="button" variant="outline" size="sm" class="gap-1.5" @click="copy(created.key)">
          <component :is="copied ? Check : Copy" class="size-3.5" />
          {{ copied ? 'Copied' : 'Copy' }}
        </Button>
        <Button type="button" variant="ghost" size="sm" @click="created = undefined">
          Done
        </Button>
      </div>
      <p class="mt-3 text-sm text-muted-foreground">
        Add it to Claude Code:
      </p>
      <div class="mt-1.5 flex items-center gap-2">
        <code class="min-w-0 flex-1 truncate rounded bg-background px-2 py-1.5 font-mono text-xs">{{ mcpCommand(created.key) }}</code>
        <Button type="button" variant="outline" size="sm" class="gap-1.5" @click="copyCommand(mcpCommand(created.key))">
          <component :is="copiedCommand ? Check : Copy" class="size-3.5" />
          {{ copiedCommand ? 'Copied' : 'Copy' }}
        </Button>
      </div>
    </div>

    <p v-if="keys.isPending.value" class="mt-5 text-sm text-muted-foreground">
      Loading keys…
    </p>
    <p v-else-if="keys.isError.value" class="mt-5 text-sm text-destructive">
      Keys couldn't be loaded: {{ keys.error.value?.message }}.
    </p>
    <p v-else-if="!keys.data.value?.length" class="mt-5 text-sm text-muted-foreground">
      No keys yet.
    </p>
    <ul v-else class="mt-5 divide-y rounded-md border">
      <li v-for="key in keys.data.value" :key="key.id" class="flex items-center gap-3 px-3 py-2 text-sm">
        <form v-if="renaming?.id === key.id" class="flex min-w-0 flex-1 items-center gap-2" @submit.prevent="saveRename">
          <Input
            v-model="renaming.name"
            class="h-8"
            autocomplete="off"
            :aria-label="`New name for ${key.name ?? 'key'}`"
            autofocus
            required
            @keydown.esc.prevent="renaming = undefined"
          />
          <Button type="submit" size="sm" :disabled="renameKey.isPending.value">
            Save
          </Button>
          <Button type="button" variant="ghost" size="sm" @click="renaming = undefined">
            Cancel
          </Button>
        </form>
        <span v-else class="min-w-0 flex-1 truncate font-medium">{{ key.name ?? 'Unnamed key' }}</span>
        <span class="font-mono text-xs text-muted-foreground">{{ key.start }}…</span>
        <span class="hidden text-xs text-muted-foreground sm:inline">created {{ timeAgo(new Date(key.createdAt)) }}</span>
        <Button v-if="renaming?.id !== key.id" variant="ghost" size="icon" class="size-8" :aria-label="`Rename ${key.name ?? 'key'}`" title="Rename" @click="startRename(key.id, key.name)">
          <Pencil class="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon" class="size-8" :aria-label="`Revoke ${key.name ?? 'key'}`" title="Revoke" @click="revoke(key.id, key.name)">
          <Trash2 class="size-3.5" />
        </Button>
      </li>
    </ul>
    <p v-if="renameError" class="mt-2 text-sm text-destructive" role="alert">
      {{ renameError }}
    </p>
  </section>
</template>
