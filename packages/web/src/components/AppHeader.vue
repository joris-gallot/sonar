<script setup lang="ts">
import { LogOut, Moon, Sun } from '@lucide/vue'
import { useDark, useToggle } from '@vueuse/core'
import { RouterLink } from 'vue-router'
import SonarMark from '@/components/SonarMark.vue'
import { Button } from '@/components/ui/button'
import { useNewInboxCount } from '@/composables/useInbox'
import { signOut } from '@/lib/auth'

const isDark = useDark()
const toggleDark = useToggle(isDark)

const newInbox = useNewInboxCount()

const LINKS = [
  { to: '/', label: 'Logs' },
  { to: '/inbox', label: 'Inbox' },
  { to: '/errors', label: 'Errors' },
  { to: '/alerts', label: 'Alerts' },
  { to: '/settings', label: 'Settings' },
]

async function leave(): Promise<void> {
  await signOut()
  window.location.assign('/sign-in')
}
</script>

<template>
  <div class="flex items-center gap-2 px-4 pt-3 sm:gap-3 sm:px-6">
    <RouterLink to="/" class="flex items-center gap-2 text-sonar" aria-label="sonar">
      <SonarMark class="size-5" />
      <span class="hidden text-[15px] font-semibold tracking-tight text-foreground sm:inline">sonar</span>
    </RouterLink>
    <nav class="ml-2 flex items-center gap-3 text-sm sm:ml-4 sm:gap-4">
      <RouterLink
        v-for="link in LINKS"
        :key="link.to"
        :to="link.to"
        class="flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
        :exact-active-class="link.to === '/' ? 'font-medium !text-foreground' : undefined"
        :active-class="link.to === '/' ? undefined : 'font-medium !text-foreground'"
      >
        {{ link.label }}
        <span v-if="link.to === '/inbox' && newInbox > 0" class="rounded-full bg-sonar px-1.5 text-[11px] leading-4 font-medium text-white tabular-nums" :aria-label="`${newInbox} new`">{{ newInbox }}</span>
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
  </div>
</template>
