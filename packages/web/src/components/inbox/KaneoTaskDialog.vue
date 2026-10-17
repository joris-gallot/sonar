<script setup lang="ts">
import type { InboxItem } from '@/composables/useInbox'
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useCreateKaneoTask, useKaneoProjects, useKaneoSettings } from '@/composables/useInbox'

const props = defineProps<{ item: InboxItem }>()
const open = defineModel<boolean>('open', { required: true })

const settings = useKaneoSettings()
const connected = computed(() => settings.data.value?.configured === true)
const projects = useKaneoProjects(() => open.value && connected.value)
const create = useCreateKaneoTask()

const projectId = ref('')
const error = ref('')

// The dialog stays mounted while the reader moves between items, possibly of another app.
watch(() => props.item.id, () => {
  projectId.value = ''
})

// Preselect the project this app's items went to last time, else the one named after the app.
watch([open, () => projects.data.value], ([isOpen, data]) => {
  if (isOpen && data && !projectId.value) {
    const app = props.item.app.toLowerCase()
    projectId.value = data.defaults[props.item.app]
      ?? data.projects.find(p => p.slug.toLowerCase() === app || p.name.toLowerCase() === app)?.id
      ?? ''
  }
  if (isOpen)
    error.value = ''
}, { immediate: true })

async function submit(): Promise<void> {
  error.value = ''
  try {
    await create.mutateAsync({ id: props.item.id, projectId: projectId.value })
    open.value = false
  }
  catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Create Kaneo task</DialogTitle>
        <DialogDescription>
          The task gets the full report and a link back here. The item is then marked handled.
        </DialogDescription>
      </DialogHeader>

      <p v-if="settings.data.value && !connected" class="text-sm">
        Kaneo isn't connected yet.
        <RouterLink to="/settings" class="font-medium underline underline-offset-2">
          Connect it in Settings
        </RouterLink>
      </p>
      <p v-else-if="projects.isError.value" class="text-sm text-destructive" role="alert">
        Projects couldn't be loaded: {{ projects.error.value?.message }}
      </p>
      <form v-else id="kaneo-task-form" class="grid gap-1.5" @submit.prevent="submit">
        <Label for="kaneo-project">Project</Label>
        <Select v-model="projectId">
          <SelectTrigger id="kaneo-project" class="w-full">
            <SelectValue :placeholder="projects.isPending.value ? 'Loading projects…' : 'Pick a project'" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="project in projects.data.value?.projects" :key="project.id" :value="project.id">
              {{ project.name }} <span class="text-muted-foreground">{{ project.slug }}</span>
            </SelectItem>
          </SelectContent>
        </Select>
        <p v-if="error" class="mt-2 text-sm text-destructive" role="alert">
          {{ error }}
        </p>
      </form>

      <DialogFooter>
        <Button variant="outline" @click="open = false">
          Cancel
        </Button>
        <Button v-if="connected" type="submit" form="kaneo-task-form" :disabled="!projectId || create.isPending.value">
          Create task
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
