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
  exId?: string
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
  if (!st?.ready || st.tourSandbox || st.S?.active?.editingWorkoutId) return true
  return !st.copyOwner() && !st.isGuest()
}

/** The exercise a tap is about: where it was, or where it has moved to. -1 for none. */
export function entryIndexOf(A: Workout, { exId, entryIdx }: Pick<SetTap, 'exId' | 'entryIdx'>): number {
  if (entryIdx != null && A.entries[entryIdx]?.id === exId) return entryIdx
  return A.entries.findIndex(e => e.id === exId)
}

/** `A` with the tapped set of entry `idx` ticked: the numbers, the tick, when it happened, and the exercise's best weight
    once all its sets are done (as the workout screen's own tick does). As it is when that set is not there. */
export function withSetTicked(A: Workout, idx: number, tap: SetTap): Workout {
  const e = A.entries[idx]
  const row = e?.sets[tap.setIdx ?? -1]
  if (!e || !row) return A
  let next: SetRow = withNumbers(row, { w: num(tap.w), r: num(tap.r), sec: num(tap.sec) })
  if (isSideSet(next))
    next = syncSideAggregate({
      ...next,
      sides: { L: { ...next.sides.L, done: true }, R: { ...next.sides.R, done: true } }
    })
  next = { ...next, done: true, at: num(tap.at) || Date.now() }
  delete next.planSec
  const sets = e.sets.map(x => (x === row ? next : x))
  const entry: Entry = { ...e, sets }
  if (sets.every(x => x.done)) entry.topW = bestWeightForEntry(entry) || null
  return { ...A, entries: A.entries.map(x => (x === e ? entry : x)) }
}

// Where in a saved workout the tapped set is. A finish leaves out the exercises without a logged set and the sets that were
// cut, so only an exercise that is there once, with all its sets, is where it was.
function placeIn(w: Workout, tap: SetTap): { idx: number; row: SetRow } | null {
  const [entry, again] = w.entries.filter(e => e.id === tap.exId)
  const row = entry?.sets[tap.setIdx ?? -1]
  return entry && row && !again && !(Number(entry.cut) > 0) ? { idx: w.entries.indexOf(entry), row } : null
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
  const w = st.S.workouts.find(x => x.id === tap.wid)
  const place = w && placeIn(w, tap)
  if (!w || !place) return st.asideTap(changed.length ? { ...tap, changed } : tap)
  if (place.row.done) return true
  st.update(s => {
    const running = s.active
    s.active = null
    const editing = editCompletedSession(s, w.id)
    change?.(s, place.idx)
    s.active = withSetTicked(s.active ?? editing, place.idx, tap)
    const saved = saveWorkoutEdit(s)
    s.active = running
    if (!saved) return
    saved.end = Math.max(saved.end ?? 0, num(tap.at) ?? 0)
    intoReopen(saved, place.idx, tap)
  })
  return true
}

// Reopen brings back the workout as it was when it ended by itself: the set goes in there too.
function intoReopen(saved: Workout, idx: number, tap: SetTap): void {
  const rec = readReopen()
  const i = tap.setIdx ?? -1
  const row = saved.entries[idx]?.sets[i]
  if (!rec || rec.wid !== saved.id || !row) return
  const sets = rec.active.entries[entryIndexOf(rec.active, tap)]?.sets
  if (!sets?.[i]) return
  sets[i] = { ...sets[i], ...row }
  saveReopen(rec)
}
