import type { UptimeStatus } from '../db/schemas/index.ts'

// One failed request is often a blip (a deploy, a dropped connection); two in a row is an outage.
export const CONFIRMATIONS = 2

export interface CheckState {
  status: UptimeStatus | 'pending'
  statusSince: Date | null
  streakStatus: UptimeStatus | null
  streak: number
  streakSince: Date | null
}

export interface Transition {
  from: CheckState['status']
  to: UptimeStatus
  // When the new state began: the first of the confirming results.
  at: Date
}

/** Folds one result into the check's state. Up is believed at once, degraded and down once confirmed. */
export function nextState(state: CheckState, observed: UptimeStatus, at: Date): { state: CheckState, transition?: Transition } {
  const continues = state.streakStatus === observed
  const streak = continues ? state.streak + 1 : 1
  const streakSince = continues ? state.streakSince ?? at : at
  const next: CheckState = { ...state, streakStatus: observed, streak, streakSince }
  const confirmed = observed === 'up' || streak >= CONFIRMATIONS
  if (!confirmed || observed === state.status)
    return { state: next }
  return {
    state: { ...next, status: observed, statusSince: streakSince },
    transition: { from: state.status, to: observed, at: streakSince },
  }
}
