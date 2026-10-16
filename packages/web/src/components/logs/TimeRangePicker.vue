<script setup lang="ts">
import type { PresetKey, TimeRange } from '@/lib/time'
import { Clock } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { formatShort, PRESETS, toLocalInput } from '@/lib/time'

const props = defineProps<{
  range: TimeRange
  resolved: { from: Date, to: Date }
}>()

const emit = defineEmits<{
  preset: [key: PresetKey]
  custom: [range: { from: Date, to: Date }]
}>()

const open = ref(false)
const from = ref('')
const to = ref('')

watch(open, (isOpen) => {
  if (isOpen) {
    from.value = toLocalInput(props.resolved.from)
    to.value = toLocalInput(props.resolved.to)
  }
})

const label = computed(() => 'preset' in props.range
  ? PRESETS.find(p => p.key === (props.range as { preset: PresetKey }).preset)!.label
  : `${formatShort(props.resolved.from)} – ${formatShort(props.resolved.to)}`)

const customError = computed(() => {
  const start = new Date(from.value)
  const end = new Date(to.value)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()))
    return 'Enter both dates.'
  if (start >= end)
    return 'The start must be before the end.'
  return ''
})

function choose(key: PresetKey): void {
  emit('preset', key)
  open.value = false
}

function applyCustom(): void {
  if (customError.value)
    return
  emit('custom', { from: new Date(from.value), to: new Date(to.value) })
  open.value = false
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button variant="outline" size="sm" class="gap-2 font-normal">
        <Clock class="size-3.5 opacity-60" />
        {{ label }}
      </Button>
    </PopoverTrigger>
    <PopoverContent class="w-72 p-0" align="end">
      <div class="flex flex-col p-1">
        <Button
          v-for="preset in PRESETS"
          :key="preset.key"
          variant="ghost"
          size="sm"
          class="justify-start font-normal"
          :class="'preset' in range && range.preset === preset.key && 'bg-accent'"
          @click="choose(preset.key)"
        >
          {{ preset.label }}
        </Button>
      </div>
      <form class="flex flex-col gap-2 border-t p-3" @submit.prevent="applyCustom">
        <label class="grid gap-1 text-xs text-muted-foreground">
          From
          <Input v-model="from" type="datetime-local" class="h-8 text-sm text-foreground" />
        </label>
        <label class="grid gap-1 text-xs text-muted-foreground">
          To
          <Input v-model="to" type="datetime-local" class="h-8 text-sm text-foreground" />
        </label>
        <p v-if="customError && from && to" class="text-xs text-destructive">
          {{ customError }}
        </p>
        <Button type="submit" size="sm" :disabled="!!customError">
          Apply range
        </Button>
      </form>
    </PopoverContent>
  </Popover>
</template>
