<script setup lang="ts">
import type { ErrorProject } from '@/composables/useErrorProjects'
import { Check, Copy, Trash2 } from '@lucide/vue'
import { useClipboard } from '@vueuse/core'
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useCreateErrorProject, useDeleteErrorProject, useErrorProjects } from '@/composables/useErrorProjects'
import { plural, timeAgo } from '@/lib/format'

const projects = useErrorProjects()
const createProject = useCreateErrorProject()
const deleteProject = useDeleteErrorProject()
const { copy, copied, text: copiedText } = useClipboard({ legacy: true })

const origin = window.location.origin
const name = ref('')
const error = ref('')

async function create(): Promise<void> {
  error.value = ''
  try {
    await createProject.mutateAsync(name.value.trim())
    name.value = ''
  }
  catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

function remove(project: ErrorProject): void {
  // eslint-disable-next-line no-alert -- a native confirm is enough for a single-user tool
  if (window.confirm(`Delete “${project.name}” and its ${plural(project.eventCount, 'error event')}? Apps using its DSN can't send errors anymore.`))
    deleteProject.mutate(project.id)
}
</script>

<template>
  <section aria-labelledby="error-projects-title">
    <h2 id="error-projects-title" class="text-sm font-semibold">
      Error tracking
    </h2>
    <p class="mt-1 text-sm text-muted-foreground">
      One project per app, each with its Sentry DSN: the apps keep their Sentry SDKs and send errors here.
    </p>
    <details class="mt-3 text-sm">
      <summary class="cursor-pointer text-muted-foreground hover:text-foreground">
        Readable stack traces for front-ends (source maps)
      </summary>
      <p class="mt-2 text-muted-foreground">
        Keep <span class="font-mono text-xs">@sentry/vite-plugin</span> and point it here: minified frames are mapped back to the source when errors come in.
        The auth token is an API key from below.
      </p>
      <pre class="mt-2 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">SENTRY_URL={{ origin }}
SENTRY_ORG=sonar
SENTRY_PROJECT=&lt;project name&gt;
SENTRY_AUTH_TOKEN=&lt;API key&gt;</pre>
    </details>

    <form class="mt-5 flex flex-wrap items-end gap-2" @submit.prevent="create">
      <div class="grid min-w-60 flex-1 gap-1.5">
        <Label for="error-project-name">Project name</Label>
        <Input id="error-project-name" v-model="name" autocomplete="off" placeholder="reviu-backend" required />
      </div>
      <Button type="submit" :disabled="createProject.isPending.value">
        Create project
      </Button>
    </form>
    <p v-if="error" class="mt-2 text-sm text-destructive" role="alert">
      {{ error }}
    </p>

    <p v-if="projects.isPending.value" class="mt-5 text-sm text-muted-foreground">
      Loading projects…
    </p>
    <p v-else-if="projects.isError.value" class="mt-5 text-sm text-destructive">
      Projects couldn't be loaded: {{ projects.error.value?.message }}.
    </p>
    <p v-else-if="!projects.data.value?.length" class="mt-5 text-sm text-muted-foreground">
      No projects yet.
    </p>
    <ul v-else class="mt-5 divide-y rounded-md border">
      <li v-for="project in projects.data.value" :key="project.id" class="grid grid-cols-1 gap-1.5 px-3 py-2.5">
        <div class="flex items-center gap-3 text-sm">
          <span class="min-w-0 flex-1 truncate font-medium">{{ project.name }}</span>
          <span class="text-xs text-muted-foreground tabular-nums">
            {{ project.lastEventAt ? `${plural(project.eventCount, 'event')}, last ${timeAgo(new Date(project.lastEventAt))}` : 'No events yet' }}
          </span>
          <Button variant="ghost" size="icon" class="size-8" :aria-label="`Delete ${project.name}`" title="Delete" @click="remove(project)">
            <Trash2 class="size-3.5" />
          </Button>
        </div>
        <div class="flex items-center gap-2">
          <code class="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">{{ project.dsn }}</code>
          <Button type="button" variant="outline" size="sm" class="gap-1.5" :aria-label="`Copy the DSN of ${project.name}`" @click="copy(project.dsn)">
            <component :is="copied && copiedText === project.dsn ? Check : Copy" class="size-3.5" />
            {{ copied && copiedText === project.dsn ? 'Copied' : 'Copy DSN' }}
          </Button>
        </div>
      </li>
    </ul>
  </section>
</template>
