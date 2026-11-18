<script setup lang="ts">
import type { Site } from '@/composables/useTraffic'
import { Check, ChevronDown } from '@lucide/vue'
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const props = defineProps<{ sites: Site[] }>()
const selected = defineModel<string>({ required: true })

const open = ref(false)
const current = computed(() => props.sites.find(s => s.id === selected.value))

function pick(id: string) {
  selected.value = id
  open.value = false
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button variant="outline" size="sm" class="w-48 justify-between gap-2 font-normal" aria-label="Site" :aria-expanded="open">
        <span class="truncate">{{ current?.name ?? 'Pick a site' }}</span>
        <ChevronDown class="size-3.5 opacity-50" />
      </Button>
    </PopoverTrigger>
    <PopoverContent class="w-60 p-0" align="start">
      <Command :model-value="selected">
        <CommandInput placeholder="Search sites" />
        <CommandList>
          <CommandEmpty>No site matches.</CommandEmpty>
          <!-- CommandItem requires a CommandGroup ancestor. -->
          <CommandGroup>
            <CommandItem v-for="s in sites" :key="s.id" :value="s.id" @select="pick(s.id)">
              <span class="truncate">{{ s.name }}</span>
              <Check class="ml-auto size-3.5" :class="s.id === selected ? 'opacity-100' : 'opacity-0'" />
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>
</template>
