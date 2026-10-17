<script setup lang="ts">
import { LogOut, Moon, Sun } from '@lucide/vue'
import { useDark, useToggle } from '@vueuse/core'
import { RouterLink } from 'vue-router'
import MobileTabBar from '@/components/MobileTabBar.vue'
import SonarMark from '@/components/SonarMark.vue'
import { Button } from '@/components/ui/button'
import { useNavLinks } from '@/composables/useNav'
import { signOut } from '@/lib/auth'

const isDark = useDark()
const toggleDark = useToggle(isDark)

const links = useNavLinks()

async function leave(): Promise<void> {
  await signOut()
  window.location.assign('/sign-in')
}
</script>

<template>
  <div class="flex items-center gap-3 px-4 pt-3 sm:px-6">
    <RouterLink to="/" class="flex items-center gap-2 text-sonar" aria-label="sonar">
      <SonarMark class="size-5" />
      <span class="text-[15px] font-semibold tracking-tight text-foreground">sonar</span>
    </RouterLink>
    <nav class="ml-4 hidden items-center gap-4 text-sm sm:flex">
      <RouterLink
        v-for="link in links"
        :key="link.to"
        :to="link.to"
        class="flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
        :exact-active-class="link.to === '/' ? 'font-medium !text-foreground' : undefined"
        :active-class="link.to === '/' ? undefined : 'font-medium !text-foreground'"
      >
        {{ link.label }}
        <span v-if="link.badge?.count" class="rounded-full bg-sonar px-1.5 text-[11px] leading-4 font-medium text-white tabular-nums" :aria-label="`${link.badge.count} ${link.badge.label}`">{{ link.badge.count }}</span>
      </RouterLink>
    </nav>
    <div class="ml-auto flex shrink-0 items-center">
      <Button variant="ghost" size="icon" class="size-8" :aria-label="isDark ? 'Use light theme' : 'Use dark theme'" @click="toggleDark()">
        <Sun v-if="isDark" class="size-4" />
        <Moon v-else class="size-4" />
      </Button>
      <Button variant="ghost" size="icon" class="size-8" aria-label="Sign out" title="Sign out" @click="leave">
        <LogOut class="size-4" />
      </Button>
    </div>
    <MobileTabBar />
  </div>
</template>
