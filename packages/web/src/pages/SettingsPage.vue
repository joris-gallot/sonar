<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AppHeader from '@/components/AppHeader.vue'
import ApiKeysSection from '@/components/settings/ApiKeysSection.vue'
import ErrorProjectsSection from '@/components/settings/ErrorProjectsSection.vue'
import KaneoSection from '@/components/settings/KaneoSection.vue'
import SitesSection from '@/components/settings/SitesSection.vue'
import UptimeChecksSection from '@/components/settings/UptimeChecksSection.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useRemoveTelegram, useSaveTelegram, useTelegramSettings, useTestTelegram } from '@/composables/useAlerts'

const settings = useTelegramSettings()
const saveTelegram = useSaveTelegram()
const removeTelegram = useRemoveTelegram()
const testTelegram = useTestTelegram()

const botToken = ref('')
const chatId = ref('')
const message = ref<{ tone: 'ok' | 'error', text: string }>()

watch(() => settings.data.value, (data) => {
  chatId.value = data?.configured ? data.chatId : ''
}, { immediate: true })

const configured = computed(() => settings.data.value?.configured === true)
const tokenHint = computed(() => settings.data.value?.configured ? settings.data.value.botTokenHint : undefined)

function report(err: unknown): void {
  message.value = { tone: 'error', text: err instanceof Error ? err.message : String(err) }
}

async function save(): Promise<void> {
  message.value = undefined
  try {
    await saveTelegram.mutateAsync({ chatId: chatId.value, ...(botToken.value.trim() && { botToken: botToken.value.trim() }) })
    botToken.value = ''
    message.value = { tone: 'ok', text: 'Saved. Send a test message to check the chat.' }
  }
  catch (err) {
    report(err)
  }
}

async function test(): Promise<void> {
  message.value = undefined
  try {
    await testTelegram.mutateAsync()
    message.value = { tone: 'ok', text: 'Test message sent. Check Telegram.' }
  }
  catch (err) {
    report(err)
  }
}

async function remove(): Promise<void> {
  message.value = undefined
  await removeTelegram.mutateAsync().catch(report)
  botToken.value = ''
}
</script>

<template>
  <div class="flex min-h-svh flex-col">
    <header class="border-b bg-background pb-3">
      <AppHeader />
    </header>

    <main class="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6">
      <h1 class="text-lg font-semibold tracking-tight">
        Settings
      </h1>

      <section aria-labelledby="telegram-title" class="mt-8">
        <h2 id="telegram-title" class="text-sm font-semibold">
          Telegram
        </h2>
        <p class="mt-1 text-sm text-muted-foreground">
          Where alerts are sent. Create a bot with @BotFather to get its token, send the bot a message, then read your chat id
          from <span class="font-mono text-xs">api.telegram.org/bot&lt;token&gt;/getUpdates</span> (the <span class="font-mono text-xs">chat.id</span> field).
        </p>

        <form class="mt-5 grid gap-4" @submit.prevent="save">
          <div class="grid gap-1.5">
            <Label for="bot-token">Bot token</Label>
            <Input
              id="bot-token"
              v-model="botToken"
              type="password"
              autocomplete="off"
              class="font-mono"
              :placeholder="tokenHint ? `Saved (${tokenHint}), leave empty to keep it` : '123456789:AA…'"
              :required="!configured"
            />
          </div>
          <div class="grid gap-1.5">
            <Label for="chat-id">Chat id</Label>
            <Input id="chat-id" v-model="chatId" autocomplete="off" class="font-mono" placeholder="123456789" required />
          </div>

          <p v-if="message" class="text-sm" :class="message.tone === 'ok' ? 'text-sonar' : 'text-destructive'" role="status">
            {{ message.text }}
          </p>

          <div class="flex flex-wrap gap-2">
            <Button type="submit" :disabled="saveTelegram.isPending.value">
              Save
            </Button>
            <Button v-if="configured" type="button" variant="outline" :disabled="testTelegram.isPending.value" @click="test">
              Send test message
            </Button>
            <Button v-if="configured" type="button" variant="ghost" class="sm:ml-auto" @click="remove">
              Disconnect Telegram
            </Button>
          </div>
        </form>
      </section>

      <ErrorProjectsSection class="mt-12" />

      <SitesSection class="mt-12" />

      <UptimeChecksSection class="mt-12" />

      <KaneoSection class="mt-12" />

      <ApiKeysSection class="mt-12" />
    </main>
  </div>
</template>
