// The lock screen's, the notification's and the Home Screen widget's buttons, each doing what its twin on
// this screen does.
import { isPaused } from '@forklift/core/workout-pause'
import { useEffect, useRef } from 'react'
import { bindLiveActions } from '../../../lib/live-activity.ts'
import { bindWidgetActions } from '../../../lib/widget-logger.ts'
import { finishWorkoutSheet } from '../../../sheets.tsx'
import { useUI } from '../../../store/useUI.ts'
import type { Live } from '../types.ts'
import { addSet, adjustRow } from './entry-edits.ts'
import type { Flow } from './flow.ts'
import { isEditing, liveState, update } from './live.ts'
import { doneSets } from './session.ts'
import { togglePause } from './session-menu.ts'
import { tickRow } from './tick.ts'

// The set a button names, when it is there to be ticked.
const openRow = (idx: number, i: number): boolean => {
  const A = liveState().active
  return !!A && !A.editingWorkoutId && !A.entries?.[idx]?.sets?.[i]?.done
}

// The time of a set (`when`) is the tap's: the page may hear of it much later (core/finish-workout.ts sessionEnd and
// lib/forgotten-workout.ts read the sets' times).
function tickFromLockScreen(flow: Flow, idx: number, i: number, at?: number, quiet = false) {
  if (!openRow(idx, i)) return
  const ui = useUI.getState()
  const restBefore = ui.timer
  // Log set on a hold that is running: the hold ends there, with what was held up to the tap.
  const own = ui.work?.owner
  if (own?.idx === idx && own.i === i && ui.finishWorkEarly) return ui.finishWorkEarly(at || Date.now())
  tickRow(flow, idx, i, { quiet, when: at })
  if (!at) return
  // The rest this tick started began at the tap, which the Lock Screen has been counting
  // down since: heard of late, it is shortened by that much, or over already.
  const rest = useUI.getState().timer
  const late = Math.floor((Date.now() - at) / 1000)
  if (late > 1 && rest && rest !== restBefore && !rest.ready && !rest.paused) useUI.getState().addRest(-late)
}

// Everything but Finish, whose sheet can discard the workout, which is the screen's.
const actions = (flow: Flow, quiet = false) => ({
  setDone: (idx: number, i: number, { at }: { at?: number }) => tickFromLockScreen(flow, idx, i, at, quiet),
  // Next exercise and Skip rest: what this screen's own Next and the rest bar's Skip do.
  next: (idx: number) =>
    update((s: Live) => {
      if (s.active && !s.active.editingWorkoutId && s.active.entries?.[idx]) s.active.cur = idx
    }),
  restSkip: () => (useUI.getState().skipRest || useUI.getState().stopRest)(),
  // Stop auto on the Lock Screen: the chain ends, as with the bar's own button.
  autoStop: () => useUI.getState().stopAuto?.(),
  timer: () => useUI.getState().timer,
  // The live widget's other buttons (Settings > Workout > Live widget), each what its twin here does.
  restAdd: (sec: number) => useUI.getState().addRest(sec),
  addSet,
  pause: (on: boolean) => {
    if (on !== isPaused(liveState().active)) togglePause()
  },
  adjust: adjustRow
})

/** The same while this screen is not open (App.tsx): each tap is new progress, and makes no sound. */
export const awayActions = () =>
  actions({ current: { marks: (liveState().active?.entries ?? []).map(doneSets), lastCur: null, reveal: false } }, true)

export function useLiveActions(flow: Flow, discard: () => void) {
  const onDiscard = useRef(discard)
  onDiscard.current = discard
  // Log set on the Home Screen widget: the same tick, once the widget's numbers are in the row
  // (lib/widget-logger.ts puts them there first).
  useEffect(
    () =>
      bindWidgetActions({
        setDone: (idx: number, i: number, { at }: { at?: number }) => {
          if (openRow(idx, i)) tickRow(flow, idx, i, { quiet: true, when: at })
        }
      }),
    [flow]
  )
  useEffect(
    () =>
      bindLiveActions({
        ...actions(flow),
        finish: () => {
          if (liveState().active && !isEditing()) finishWorkoutSheet({ onDiscard: () => onDiscard.current() })
        }
      }),
    [flow]
  )
}
