<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import SonarMark from '@/components/SonarMark.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authClient, setCurrentUser } from '@/lib/auth'

const props = defineProps<{
  mode: 'sign-in' | 'setup'
}>()

const route = useRoute()
const router = useRouter()

const email = ref('')
const password = ref('')
const confirmPassword = ref('')
const setupCode = ref('')
const error = ref('')
const submitting = ref(false)

const setup = computed(() => props.mode === 'setup')

async function submit(): Promise<void> {
  error.value = ''
  if (setup.value && password.value !== confirmPassword.value) {
    error.value = 'The passwords don’t match.'
    return
  }
  submitting.value = true
  try {
    const { data, error: failure } = setup.value
      ? await authClient.signUp.email(
          { email: email.value, password: password.value, name: email.value.split('@')[0]! },
          { headers: { 'x-setup-code': setupCode.value.trim() } },
        )
      : await authClient.signIn.email({ email: email.value, password: password.value })
    if (failure) {
      error.value = failure.message ?? 'Something went wrong. Try again.'
      return
    }
    setCurrentUser(data.user)
    const redirect = typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/') ? route.query.redirect : '/'
    await router.replace(redirect)
  }
  finally {
    submitting.value = false
  }
}
</script>

<template>
  <main class="flex min-h-svh items-center justify-center px-4 py-12">
    <div class="w-full max-w-sm">
      <div class="flex items-center gap-2 text-sonar">
        <SonarMark class="size-6" />
        <span class="text-base font-semibold tracking-tight text-foreground">sonar</span>
      </div>

      <h1 class="mt-8 text-xl font-semibold tracking-tight">
        {{ setup ? 'Create your account' : 'Sign in' }}
      </h1>
      <p class="mt-1.5 text-sm text-muted-foreground">
        <template v-if="setup">
          This instance has a single account and nobody has created it yet. The setup code is in the server logs, on the line starting with “No account yet”.
        </template>
        <template v-else>
          Use the account created when sonar was set up.
        </template>
      </p>

      <form class="mt-6 grid gap-4" @submit.prevent="submit">
        <div class="grid gap-1.5">
          <Label for="email">Email</Label>
          <Input id="email" v-model="email" type="email" autocomplete="email" required autofocus />
        </div>
        <div class="grid gap-1.5">
          <Label for="password">Password</Label>
          <Input id="password" v-model="password" type="password" :autocomplete="setup ? 'new-password' : 'current-password'" :minlength="setup ? 8 : undefined" required />
          <p v-if="setup" class="text-xs text-muted-foreground">
            At least 8 characters.
          </p>
        </div>
        <div v-if="setup" class="grid gap-1.5">
          <Label for="confirm-password">Confirm password</Label>
          <Input id="confirm-password" v-model="confirmPassword" type="password" autocomplete="new-password" required />
        </div>
        <div v-if="setup" class="grid gap-1.5">
          <Label for="setup-code">Setup code</Label>
          <Input id="setup-code" v-model="setupCode" autocomplete="off" spellcheck="false" class="font-mono" required />
        </div>

        <p v-if="error" class="text-sm text-destructive" role="alert">
          {{ error }}
        </p>

        <Button type="submit" class="mt-1" :disabled="submitting">
          {{ setup ? 'Create account' : 'Sign in' }}
        </Button>
      </form>
    </div>
  </main>
</template>
