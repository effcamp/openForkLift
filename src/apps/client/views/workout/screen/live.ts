// The open workout as it is right now. What a button, a timer or the lock screen does goes through here
// rather than through a render's copy, which may be a tick behind.
import { modeOf } from '@forklift/core/history'
import { useUI } from '../../../store/useUI.ts'
import { type Live, useLiveStore } from '../types.ts'

export const liveState = (): Live => useLiveStore.getState().S
export const update = (fn: (s: Live) => void, push?: boolean) => useLiveStore.getState().update(fn, push)
/** A saved workout being edited, not one being done. */
export const isEditing = () => !!liveState().active.editingWorkoutId
export const modeAt = (idx: number) => {
  const e = liveState().active.entries[idx]!
  return modeOf({ ...e.target, id: e.id })
}

export const startRest: ReturnType<typeof useUI.getState>['startRest'] = (...rest) => {
  // A past workout has no rest to time: the sets were done days ago. The work timer for
  // timed sets stays, since counting a hold is how its duration gets entered.
  if (liveState().active.backfill || isEditing()) return
  useUI.getState().startRest(...rest)
}

export const toast: ReturnType<typeof useUI.getState>['toast'] = (...a) => useUI.getState().toast(...a)
