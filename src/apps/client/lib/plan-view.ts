// Which of Lift's three views shows: Schedule (how you train, and when), Routines (what you train)
// or Exercises (the exercise library). The last one you looked at comes back: a per-device
// convenience, never synced, so it lives in this browser's storage and not in S. Outside Plan.tsx,
// as the + on Lift (components/LiftFab.tsx) goes by it too.
import { useSyncExternalStore } from 'react'

export const PLAN_VIEW_KEY = 'gym_plan_view'
const VIEWS = ['schedule', 'routines', 'exercises']
const listeners = new Set<() => void>()
// what a private window, which remembers nothing, shows until it closes
let unsaved: string | null = null

function readView(): string {
  let v = unsaved
  try {
    v = localStorage.getItem(PLAN_VIEW_KEY) ?? unsaved
  } catch {
    /* private mode */
  }
  return v && VIEWS.includes(v) ? v : 'schedule'
}

/** Opens Lift on this view, now and next time: `/library` (old links, Muscles' back) lands on Exercises. */
export function rememberPlanView(v: string) {
  try {
    localStorage.setItem(PLAN_VIEW_KEY, v)
    unsaved = null
  } catch {
    unsaved = v
  }
  for (const tell of listeners) tell()
}

export const usePlanView = (): string =>
  useSyncExternalStore(tell => {
    listeners.add(tell)
    return () => listeners.delete(tell)
  }, readView)
