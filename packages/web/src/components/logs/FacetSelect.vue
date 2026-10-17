<script setup lang="ts">
import { Check, ChevronDown } from '@lucide/vue'
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const props = defineProps<{
  label: string
  options: string[]
  loading?: boolean
  // Shown when there is nothing to pick; describes the period the options come from.
  emptyText?: string
}>()

const selected = defineModel<string[]>({ required: true })

// Keep selected values listed even when they have no logs in the current range.
const items = computed(() => [...new Set([...selected.value, ...props.options])].sort())

const summary = computed(() => {
  if (selected.value.length === 0)
    return `All ${props.label}`
  if (selected.value.length === 1)
    return selected.value[0]
  return `${selected.value.length} ${props.label}`
})
</script>

<template>
  <Popover>
    <PopoverTrigger as-child>
      <Button variant="outline" size="sm" class="max-w-52 justify-between gap-2 font-normal" :class="selected.length ? 'border-sonar/60' : ''">
        <span class="truncate">{{ summary }}</span>
        <ChevronDown class="size-3.5 opacity-50" />
      </Button>
    </PopoverTrigger>
    <PopoverContent class="w-64 p-0" align="start">
      <p v-if="items.length === 0" class="px-3 py-6 text-center text-sm text-muted-foreground">
        {{ loading ? `Loading ${label}…` : emptyText ?? `No ${label} have sent logs in this time range.` }}
      </p>
      <Command v-else v-model="selected" multiple>
        <CommandInput :placeholder="`Filter ${label}`" />
        <CommandList>
          <CommandEmpty>No {{ label }} match.</CommandEmpty>
          <!-- CommandItem requires a CommandGroup ancestor. -->
          <CommandGroup>
            <CommandItem v-for="item in items" :key="item" :value="item" class="font-mono text-xs">
              <Check class="size-3.5" :class="selected.includes(item) ? 'opacity-100' : 'opacity-0'" />
              <span class="truncate">{{ item }}</span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
      <div v-if="selected.length" class="border-t p-1">
        <Button variant="ghost" size="sm" class="w-full" @click="selected = []">
          Clear selection
        </Button>
      </div>
    </PopoverContent>
  </Popover>
</template>
