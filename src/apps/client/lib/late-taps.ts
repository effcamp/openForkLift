// What the taps on the workout's notification (lib/live-activity.ts) and on the Home Screen widget (lib/widget-logger.ts)
// have in common once the app hears of them: when they have to wait, which set one is about, and what becomes of one whose
// workout has ended meanwhile. That one goes into the saved workout when it is clear which set it ticked, through the
// editor's own save (lib/session-edit.ts). Otherwise the store keeps it aside and says so (asideTap).
import { readReopen, saveReopen } from './forgotten-workout.ts'
import { editCompletedSession, saveWorkoutEdit } from './session-edit.ts'
import { withNumbers } from './live-adjust.ts'
import { bestWeightForEntry } from '@forklift/core/history'
import { isSideSet, syncSideAggregate } from '@forklift/core/workout-model'
import type { Entry, SetRow, State, Workout } from '@forklift/core/model'
import type { StoreState } from '../store/useStore.ts'

/** Log set, on the notification or the widget. The widget brings the numbers it showed. */
export interface SetTap {
  id: string
  wid?: string
  exId?: unknown
  entryIdx?: number
  setIdx?: number
  w?: unknown
  r?: unknown
  sec?: unknown
  at?: unknown
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** Not now: the copy is not back yet, or it is not the one the tap is for (the tour's, a saved workout being edited, nobody's
    after a sign-out). The tap stays in the phone's queue. */
export function tapsWait(st: StoreState | null | undefined): boolean {
  if (!st || st.ready === false || st.tourSandbox || st.S?.active?.editingWorkoutId) return true
  return st.copyOwner?.() === '' && !st.isGuest?.()
}

/** The exercise a tap is about: where it was, or where it has moved to. -1 for none. */
export function entryIndexOf(A: Workout, tap: Pick<SetTap, 'exId' | 'entryIdx'>): number {
  const at = tap.entryIdx == null ? null : A.entries[tap.entryIdx]
  if (at && String(at.id) === String(tap.exId)) return tap.entryIdx!
  return A.entries.findIndex(e => String(e.id) === String(tap.exId))
}

/** `A` with the tapped set of entry `idx` ticked: the numbers, the tick, when it happened, and the exercise's best weight
    once all its sets are done (as the workout screen's own tick does). */
export function withSetTicked(A: Workout, idx: number, tap: SetTap): Workout {
  const e = A.entries[idx]!
  let next: SetRow = withNumbers(e.sets[tap.setIdx!]!, { w: num(tap.w), r: num(tap.r), sec: num(tap.sec) })
  if (isSideSet(next))
    next = syncSideAggregate({
      ...next,
      sides: { L: { ...next.sides.L, done: true }, R: { ...next.sides.R, done: true } }
    })
  next = { ...next, done: true, at: num(tap.at) || Date.now() }
  delete next.planSec
  const sets = e.sets.map((x, i) => (i === tap.setIdx ? next : x))
  const entry: Entry = { ...e, sets }
  if (sets.every(x => x.done)) entry.topW = bestWeightForEntry(entry) || null
  return { ...A, entries: A.entries.map((x, i) => (i === idx ? entry : x)) }
}

// Where in a saved workout the tapped set is, or -1. A finish leaves out the exercises without a logged set and the sets that
// were cut, so only an exercise that is there once, with all its sets, is where it was.
function placeIn(w: Workout, tap: SetTap): number {
  const same = w.entries.filter(e => String(e.id) === String(tap.exId))
  if (same.length !== 1 || Number(same[0]!.cut) > 0 || !same[0]!.sets[tap.setIdx ?? -1]) return -1
  return w.entries.indexOf(same[0]!)
}

/**
 * A set tapped in a workout that is not running (any more). `change` puts the numbers changed before it on the notification
 * in the workout being edited; `changed` is what is kept of them with a tap that has no place. False when it could not be
 * kept either: it has to stay in the queue.
 */
export function lateTap(
  st: StoreState,
  tap: SetTap,
  { changed = [], change }: { changed?: object[]; change?: (s: State, idx: number) => void } = {}
): boolean {
  const w = (st.S.workouts || []).find(x => x.id != null && String(x.id) === tap.wid)
  const idx = w ? placeIn(w, tap) : -1
  if (!w || idx < 0) return st.asideTap?.(changed.length ? { ...tap, changed } : tap) !== false
  if (w.entries[idx]!.sets[tap.setIdx!]!.done) return true
  st.update(s => {
    const running = s.active
    s.active = null
    editCompletedSession(s, w.id)
    change?.(s, idx)
    s.active = withSetTicked(s.active!, idx, tap)
    const saved = saveWorkoutEdit(s)
    const at = num(tap.at) ?? 0
    if (saved && at > (saved.end ?? 0)) saved.end = at
    s.active = running
    if (saved) intoReopen(saved, idx, tap)
  })
  return true
}

// Reopen brings back the workout as it was when it ended by itself: the set goes in there too.
function intoReopen(saved: Workout, idx: number, tap: SetTap): void {
  const rec = readReopen()
  if (rec?.wid !== saved.id) return
  const at = entryIndexOf(rec.active, tap)
  const row = saved.entries[idx]?.sets[tap.setIdx!]
  const sets = rec.active.entries[at]?.sets
  if (!row || !sets?.[tap.setIdx!]) return
  sets[tap.setIdx!] = { ...sets[tap.setIdx!], ...row }
  saveReopen(rec)
}
