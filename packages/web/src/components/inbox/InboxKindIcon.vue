<script setup lang="ts">
import type { InboxItem } from '@/composables/useInbox'
import { Bug, Lightbulb, Zap } from '@lucide/vue'

defineProps<{ kind: InboxItem['kind'] }>()
</script>

<template>
  <Zap v-if="kind === 'crash'" class="text-level-error" aria-label="Crash" />
  <Bug v-else-if="kind === 'bug'" class="text-level-warn" aria-label="Bug report" />
  <Lightbulb v-else class="text-sonar" aria-label="Feature request" />
</template>
