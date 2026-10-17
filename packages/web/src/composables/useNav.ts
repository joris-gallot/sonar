import type { Component } from 'vue'
import { Bell, ChartColumn, Flame, Inbox, ScrollText, Settings } from '@lucide/vue'
import { computed } from 'vue'
import { useUnresolvedErrorCount } from '@/composables/useErrors'
import { useNewInboxCount } from '@/composables/useInbox'

export interface NavLink {
  to: string
  label: string
  icon: Component
  // What needs attention there: new inbox items, unresolved errors.
  badge?: { count: number, label: string }
}

/** The app's sections, shared by the top nav (desktop) and the tab bar (mobile). */
export function useNavLinks() {
  const newInbox = useNewInboxCount()
  const unresolvedErrors = useUnresolvedErrorCount()
  return computed<NavLink[]>(() => [
    { to: '/', label: 'Logs', icon: ScrollText },
    { to: '/inbox', label: 'Inbox', icon: Inbox, badge: { count: newInbox.value, label: 'new' } },
    { to: '/errors', label: 'Errors', icon: Flame, badge: { count: unresolvedErrors.value, label: 'unresolved' } },
    { to: '/traffic', label: 'Traffic', icon: ChartColumn },
    { to: '/alerts', label: 'Alerts', icon: Bell },
    { to: '/settings', label: 'Settings', icon: Settings },
  ])
}
