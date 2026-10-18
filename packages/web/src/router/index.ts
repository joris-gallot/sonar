import { createRouter, createWebHistory } from 'vue-router'
import { currentUser, needsSetup } from '@/lib/auth'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'logs', component: () => import('@/pages/LogsPage.vue') },
    { path: '/inbox', name: 'inbox', component: () => import('@/pages/InboxPage.vue') },
    { path: '/inbox/:id(\\d+)', name: 'inbox-item', component: () => import('@/pages/InboxPage.vue'), props: true },
    { path: '/errors', name: 'errors', component: () => import('@/pages/ErrorsPage.vue') },
    { path: '/errors/:id(\\d+)', name: 'error-issue', component: () => import('@/pages/ErrorsPage.vue'), props: true },
    { path: '/uptime', name: 'uptime', component: () => import('@/pages/UptimePage.vue') },
    { path: '/uptime/:id(\\d+)', name: 'uptime-check', component: () => import('@/pages/UptimePage.vue'), props: true },
    { path: '/servers', name: 'servers', component: () => import('@/pages/ServersPage.vue') },
    { path: '/traffic', name: 'traffic', component: () => import('@/pages/TrafficPage.vue') },
    { path: '/alerts', name: 'alerts', component: () => import('@/pages/AlertsPage.vue') },
    { path: '/settings', name: 'settings', component: () => import('@/pages/SettingsPage.vue') },
    { path: '/sign-in', name: 'sign-in', component: () => import('@/pages/AuthPage.vue'), props: { mode: 'sign-in' }, meta: { public: true } },
    { path: '/setup', name: 'setup', component: () => import('@/pages/AuthPage.vue'), props: { mode: 'setup' }, meta: { public: true } },
  ],
})

// Guests go to setup on a fresh instance and to sign-in otherwise; signed-in users skip both.
router.beforeEach(async (to) => {
  const user = await currentUser()
  if (user)
    return to.meta.public ? { name: 'logs' } : undefined

  const target = await needsSetup() ? 'setup' : 'sign-in'
  if (to.name === target)
    return undefined
  return { name: target, query: to.meta.public || to.fullPath === '/' ? undefined : { redirect: to.fullPath } }
})

// A tab opened before a deploy asks for the previous build's chunks, which are gone: load the page it
// was going to from the server, which serves the new build. Once per path, so a chunk that is still
// missing (the server restarting) shows the error instead of reloading in a loop.
const CHUNK_ERROR = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i
const RELOADED_KEY = 'sonar:reloaded-for-chunk'

router.onError((error: unknown, to) => {
  if (!(error instanceof Error) || !CHUNK_ERROR.test(error.message))
    return
  try {
    if (sessionStorage.getItem(RELOADED_KEY) === to.fullPath)
      return
    sessionStorage.setItem(RELOADED_KEY, to.fullPath)
  }
  catch {
    return
  }
  window.location.assign(to.fullPath)
})

router.afterEach((_to, _from, failure) => {
  if (failure)
    return
  try {
    sessionStorage.removeItem(RELOADED_KEY)
  }
  catch {}
})
