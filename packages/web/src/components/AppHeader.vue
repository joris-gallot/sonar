<script setup lang="ts">
import { LogOut, Moon, Sun } from '@lucide/vue'
import { useDark, useToggle } from '@vueuse/core'
import { RouterLink } from 'vue-router'
import SonarMark from '@/components/SonarMark.vue'
import { Button } from '@/components/ui/button'
import { signOut } from '@/lib/auth'

const isDark = useDark()
const toggleDark = useToggle(isDark)

const LINKS = [
  { to: '/', label: 'Logs' },
  { to: '/alerts', label: 'Alerts' },
  { to: '/settings', label: 'Settings' },
]

async function leave(): Promise<void> {
  await signOut()
  window.location.assign('/sign-in')
}
</script>

<template>
  <div class="flex items-center gap-3 px-4 pt-3 sm:px-6">
    <RouterLink to="/" class="flex items-center gap-2 text-sonar">
      <SonarMark class="size-5" />
      <span class="text-[15px] font-semibold tracking-tight text-foreground">sonar</span>
    </RouterLink>
    <nav class="ml-4 flex items-center gap-4 text-sm">
      <RouterLink
        v-for="link in LINKS"
        :key="link.to"
        :to="link.to"
        class="text-muted-foreground hover:text-foreground"
        exact-active-class="font-medium !text-foreground"
      >
        {{ link.label }}
      </RouterLink>
    </nav>
    <div class="ml-auto flex items-center gap-1">
      <Button variant="ghost" size="icon" class="size-8" :aria-label="isDark ? 'Use light theme' : 'Use dark theme'" @click="toggleDark()">
        <Sun v-if="isDark" class="size-4" />
        <Moon v-else class="size-4" />
      </Button>
      <Button variant="ghost" size="icon" class="size-8" aria-label="Sign out" title="Sign out" @click="leave">
        <LogOut class="size-4" />
      </Button>
    </div>
  </div>
</template>
