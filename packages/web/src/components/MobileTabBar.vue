<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { useNavLinks } from '@/composables/useNav'

const links = useNavLinks()
</script>

<template>
  <!-- Thumb-reachable sections on phones, badges always in sight; the top nav takes over from sm up. -->
  <nav class="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden" aria-label="Sections">
    <ul class="grid grid-cols-7">
      <li v-for="link in links" :key="link.to">
        <RouterLink
          :to="link.to"
          class="flex flex-col items-center gap-0.5 py-2 text-[11px] text-muted-foreground"
          :exact-active-class="link.to === '/' ? '!text-foreground font-medium' : undefined"
          :active-class="link.to === '/' ? undefined : '!text-foreground font-medium'"
        >
          <span class="relative">
            <component :is="link.icon" class="size-5" />
            <span
              v-if="link.badge?.count"
              class="absolute -top-1.5 left-3.5 min-w-4 rounded-full bg-sonar px-1 text-center text-[10px] leading-4 font-medium text-white tabular-nums"
              :aria-label="`${link.badge.count} ${link.badge.label}`"
            >{{ link.badge.count > 99 ? '99+' : link.badge.count }}</span>
          </span>
          {{ link.label }}
        </RouterLink>
      </li>
    </ul>
  </nav>
</template>
