import { createRouter, createWebHistory } from 'vue-router'
import { currentUser, needsSetup } from '@/lib/auth'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'logs', component: () => import('@/pages/LogsPage.vue') },
    { path: '/inbox', name: 'inbox', component: () => import('@/pages/InboxPage.vue') },
    { path: '/inbox/:id(\\d+)', name: 'inbox-item', component: () => import('@/pages/InboxPage.vue'), props: true },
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
