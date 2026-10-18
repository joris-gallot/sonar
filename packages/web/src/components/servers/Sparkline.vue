<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ values: (number | null)[], max?: number, label: string }>()

const W = 100
const H = 24

const path = computed(() => {
  const known = props.values.filter((v): v is number => v !== null)
  if (known.length < 2)
    return ''
  const top = props.max ?? Math.max(...known) * 1.1
  const step = W / (props.values.length - 1)
  let d = ''
  let open = false
  props.values.forEach((v, i) => {
    if (v === null) {
      open = false
      return
    }
    d += `${open ? 'L' : 'M'}${(i * step).toFixed(1)},${(H - (top ? Math.min(1, v / top) : 0) * H).toFixed(1)}`
    open = true
  })
  return d
})
</script>

<template>
  <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" class="h-6 w-full" role="img" :aria-label="label">
    <path v-if="path" :d="path" fill="none" class="stroke-sonar" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
  </svg>
</template>
