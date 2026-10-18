<script setup lang="ts">
import { Ellipsis } from '@lucide/vue'
import { computed, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useNavLinks } from '@/composables/useNav'

// Six tabs fit a phone's width; the sections left (alerts, settings) go under "More".
const TABS = 6

const route = useRoute()
const links = useNavLinks()
const tabs = computed(() => links.value.slice(0, TABS))
const more = computed(() => links.value.slice(TABS))
const moreActive = computed(() => more.value.some(link => route.path.startsWith(link.to)))
const moreBadge = computed(() => more.value.reduce((n, link) => n + (link.badge?.count ?? 0), 0))
const open = ref(false)
</script>

<template>
  <!-- Thumb-reachable sections on phones, badges always in sight; the top nav takes over from sm up. -->
  <nav class="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden" aria-label="Sections">
    <ul class="grid grid-cols-7">
      <li v-for="link in tabs" :key="link.to">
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
      <li>
        <Popover v-model:open="open">
          <PopoverTrigger as-child>
            <button type="button" class="flex w-full flex-col items-center gap-0.5 py-2 text-[11px] text-muted-foreground" :class="moreActive && '!text-foreground font-medium'">
              <span class="relative">
                <Ellipsis class="size-5" />
                <span v-if="moreBadge" class="absolute -top-1.5 left-3.5 min-w-4 rounded-full bg-sonar px-1 text-center text-[10px] leading-4 font-medium text-white tabular-nums">{{ moreBadge }}</span>
              </span>
              More
            </button>
          </PopoverTrigger>
          <PopoverContent side="top" align="end" class="w-44 p-1">
            <RouterLink
              v-for="link in more"
              :key="link.to"
              :to="link.to"
              class="flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm hover:bg-muted"
              active-class="font-medium bg-muted"
              @click="open = false"
            >
              <component :is="link.icon" class="size-4 text-muted-foreground" />
              {{ link.label }}
            </RouterLink>
          </PopoverContent>
        </Popover>
      </li>
    </ul>
  </nav>
</template>
