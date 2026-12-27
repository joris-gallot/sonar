<script setup lang="ts">
import type { Site } from '@/composables/useTraffic'
import { Check, Copy, Pencil, Trash2 } from '@lucide/vue'
import { useClipboard } from '@vueuse/core'
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useDeleteSite, useSaveSite, useSites } from '@/composables/useTraffic'

const sites = useSites()
const saveSite = useSaveSite()
const deleteSite = useDeleteSite()
const { copy, copied, text: copiedText } = useClipboard({ legacy: true })

const origin = window.location.origin
const name = ref('')
const domains = ref('')
const existingId = ref('')
const error = ref('')

const snippet = (site: Site) => `<script defer src="${origin}/script.js" data-website-id="${site.id}"></scr${'ipt'}>`

async function create(): Promise<void> {
  error.value = ''
  try {
    await saveSite.mutateAsync({
      input: {
        name: name.value.trim(),
        domains: domains.value.split(',').map(d => d.trim()).filter(Boolean),
        ...(existingId.value.trim() && { id: existingId.value.trim() }),
      },
    })
    name.value = ''
    domains.value = ''
    existingId.value = ''
  }
  catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

const editing = ref<{ id: string, name: string, domains: string }>()
const editError = ref('')

function startEdit(site: Site): void {
  editError.value = ''
  editing.value = { id: site.id, name: site.name, domains: site.domains.join(', ') }
}

async function saveEdit(): Promise<void> {
  const target = editing.value
  if (!target)
    return
  editError.value = ''
  try {
    await saveSite.mutateAsync({
      id: target.id,
      input: { name: target.name.trim(), domains: target.domains.split(',').map(d => d.trim()).filter(Boolean) },
    })
    editing.value = undefined
  }
  catch (err) {
    editError.value = err instanceof Error ? err.message : String(err)
  }
}

function remove(site: Site): void {
  // eslint-disable-next-line no-alert -- a native confirm is enough for a single-user tool
  if (window.confirm(`Delete “${site.name}” and all its traffic data?`))
    deleteSite.mutate(site.id)
}
</script>

<template>
  <section aria-labelledby="sites-title">
    <h2 id="sites-title" class="text-sm font-semibold">
      Websites
    </h2>
    <p class="mt-1 text-sm text-muted-foreground">
      Visitors and events without cookies. The script speaks Umami's API: a site already tracked by Umami only changes the script's URL,
      and keeps its <span class="font-mono text-xs">data-umami-event</span> attributes and <span class="font-mono text-xs">umami.track()</span> calls.
    </p>

    <form class="mt-5 grid gap-3" @submit.prevent="create">
      <div class="grid gap-3 sm:grid-cols-2">
        <div class="grid gap-1.5">
          <Label for="site-name">Name</Label>
          <Input id="site-name" v-model="name" autocomplete="off" placeholder="reviu.dev" required />
        </div>
        <div class="grid gap-1.5">
          <Label for="site-domains">Domains <span class="font-normal text-muted-foreground">(optional)</span></Label>
          <Input id="site-domains" v-model="domains" autocomplete="off" placeholder="reviu.dev, www.reviu.dev" />
        </div>
      </div>
      <div class="grid gap-1.5">
        <Label for="site-id">Umami website id <span class="font-normal text-muted-foreground">(optional, keeps the site's script tag as it is)</span></Label>
        <Input id="site-id" v-model="existingId" autocomplete="off" class="font-mono" placeholder="4da481f3-4f4e-4aa1-a3b3-3d4ab7602bb8" />
      </div>
      <p v-if="error" class="text-sm text-destructive" role="alert">
        {{ error }}
      </p>
      <div>
        <Button type="submit" :disabled="saveSite.isPending.value">
          Add website
        </Button>
      </div>
    </form>

    <p v-if="sites.isPending.value" class="mt-5 text-sm text-muted-foreground">
      Loading websites…
    </p>
    <p v-else-if="!sites.data.value?.length" class="mt-5 text-sm text-muted-foreground">
      No websites yet.
    </p>
    <ul v-else class="mt-5 divide-y rounded-md border">
      <li v-for="site in sites.data.value" :key="site.id" class="grid grid-cols-1 gap-1.5 px-3 py-2.5">
        <form v-if="editing?.id === site.id" class="grid gap-2" @submit.prevent="saveEdit" @keydown.esc.prevent="editing = undefined">
          <div class="grid gap-2 sm:grid-cols-2">
            <Input v-model="editing.name" class="h-8" autocomplete="off" :aria-label="`New name for ${site.name}`" autofocus required />
            <Input v-model="editing.domains" class="h-8" autocomplete="off" :aria-label="`Domains of ${site.name}`" placeholder="Any domain" />
          </div>
          <p v-if="editError" class="text-sm text-destructive" role="alert">
            {{ editError }}
          </p>
          <div class="flex gap-2">
            <Button type="submit" size="sm" :disabled="saveSite.isPending.value">
              Save
            </Button>
            <Button type="button" variant="ghost" size="sm" @click="editing = undefined">
              Cancel
            </Button>
          </div>
        </form>
        <div v-else class="flex items-center gap-3 text-sm">
          <span class="min-w-0 flex-1 truncate font-medium">{{ site.name }}</span>
          <span class="truncate text-xs text-muted-foreground">{{ site.domains.length ? site.domains.join(', ') : 'Any domain' }}</span>
          <Button variant="ghost" size="icon" class="size-8" :aria-label="`Edit ${site.name}`" title="Edit" @click="startEdit(site)">
            <Pencil class="size-3.5" />
          </Button>
          <Button variant="ghost" size="icon" class="size-8" :aria-label="`Delete ${site.name}`" title="Delete" @click="remove(site)">
            <Trash2 class="size-3.5" />
          </Button>
        </div>
        <div class="flex items-center gap-2">
          <code class="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">{{ snippet(site) }}</code>
          <Button type="button" variant="outline" size="sm" class="gap-1.5" :aria-label="`Copy the script tag of ${site.name}`" @click="copy(snippet(site))">
            <component :is="copied && copiedText === snippet(site) ? Check : Copy" class="size-3.5" />
            {{ copied && copiedText === snippet(site) ? 'Copied' : 'Copy' }}
          </Button>
        </div>
      </li>
    </ul>
  </section>
</template>
