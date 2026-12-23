// Logging a workout after the fact. The session itself is the ordinary active workout with a
// `backfill` field on it; these helpers are the parts that differ from a live session, kept
// pure so the date arithmetic and the history surgery can be tested without the UI.
import { bestWeightForEntry } from './history.ts'
import { isOff, isSkipped } from './cut-sets.ts'
import { isSideSet, syncSideAggregate } from './workout-model.ts'
import type { Backfill, Entry, State, Workout } from './model.ts'
import { instantAt, isClock, isDay } from './time.ts'

export type { Backfill }
type Active = Workout

export const workoutsOn = (S: Pick<State, 'workouts'>, iso: string): Workout[] =>
  (S.workouts || []).filter(w => w.d === iso)

// Epoch of `iso` at the given wall-clock time, in the browser's zone — the same zone
// todayISO() and isoOf() use, so `d` and `start` agree the way they do for a live session.
export const backfillStart = (iso: string, time: string | null = '18:00'): number => {
  const [h, m] = String(time || '18:00')
    .split(':')
    .map(Number)
  const clock = String(h || 0).padStart(2, '0') + ':' + String(m || 0).padStart(2, '0')
  return isDay(iso) && isClock(clock) ? instantAt(iso, clock) : NaN
}

// A live session ends when you tap finish; a logged one ends when you said it did.
export const backfillEnd = (active: Active): number =>
  (active.start as number) + Math.max(1, active.backfill?.durationMin || 60) * 60000

// The history a session logged into the past is built from (#284): only what came before it.
// Built from the whole log, "Log this workout" for a missed Monday opened at the weights Friday's
// session had progressed to and saved them as Monday's — a spike on the chart, and a best set dated
// days before it was lifted. A session sits where insertChronological files it, so everything filed
// ahead of that spot is its past: earlier days, and earlier the same day. The workout it replaces
// is not, since that one is gone once this is saved. A confirmed working weight (exWeights) dated
// after the day is later progression as well; one with no date is kept, nothing says when it came.
// A view for reading only: the lists are new, everything else is S's own.
// `strict` leaves out a workout started at the very same moment too: the one being edited, when
// it predates ids and has none to leave it out by.
export function historyAsOf<S extends Partial<State>>(
  S: S,
  {
    d,
    start = 0,
    replaceId = null,
    strict = false
  }: { d: string; start?: number; replaceId?: string | null; strict?: boolean }
): S {
  const sameDayBefore = (w: Workout) => (strict ? (w.start || 0) < start : (w.start || 0) <= start)
  const filedBefore = (w: Workout) => (w.d || '') < d || ((w.d || '') === d && sameDayBefore(w))
  const workouts = (S.workouts || []).filter(w => filedBefore(w) && !(replaceId != null && w.id === replaceId))
  const exWeights = Object.fromEntries(Object.entries(S.exWeights || {}).filter(([, kept]) => !kept?.d || kept.d <= d))
  return { ...S, workouts, exWeights }
}

// The history the running session is built from and held against: as of its own day while it is
// logged into the past, and the whole log for a live one (S itself, so that costs nothing). A
// saved workout open in the editor is held against what came before it, without itself: read
// from the whole log, its "Last time" line was itself, or a later session, and the Best chip
// compared it with lifts made after it (QA 1.3.9).
export const sessionHistory = <S extends Partial<State>>(S: S): S => {
  const A = S?.active as Active | null | undefined
  if (A?.backfill) return historyAsOf(S, { d: A.d, start: A.start, replaceId: A.backfill.replaceId })
  if (A?.editingWorkoutId != null)
    return historyAsOf(S, { d: A.d, start: A.start, replaceId: A.editingWorkoutId, strict: true })
  return S
}

// The workouts array is chronological (History reverses it), so a past workout cannot just be
// pushed — it goes where its date and start time put it, after anything from the same moment.
export function insertChronological<W extends Pick<Workout, 'd' | 'start'>>(workouts: readonly W[], w: W): W[] {
  const key = (x: W): [string, number] => [x.d || '', x.start || 0]
  const [d, s] = key(w)
  let i = workouts.length
  while (i > 0) {
    const [pd, ps] = key(workouts[i - 1] as W)
    if (pd < d || (pd === d && ps <= s)) break
    i--
  }
  return [...workouts.slice(0, i), w, ...workouts.slice(i)]
}

// The photos and videos of `from` that `to` lacks, after its own. They are carried as they are: readers normalise and cap
// (media-refs.ts workoutMediaOf).
function carryMedia(to: Workout, from: Workout): void {
  const listOf = (w: Workout) => (Array.isArray(w.media) ? (w.media as ({ hash?: unknown } | null)[]) : [])
  const have = new Set(listOf(to).map(m => m?.hash))
  const more = listOf(from).filter((m, i, all) => {
    const hash = m?.hash
    return typeof hash === 'string' && !have.has(hash) && all.findIndex(x => x?.hash === hash) === i
  })
  if (more.length) to.media = [...listOf(to), ...structuredClone(more)] as Workout['media']
}

// The history after a backfilled session is filed: the workout it replaces (if any) is gone
// and the new one sits in date order. Returns a new array; the caller stores it.
//
// Replacing re-logs that day's sets, not its photos and videos or its session note: those move
// onto the new record (the media after any it has; the note ahead of one written now), so the progress photo or the "felt the knee" of a day
// logged again is not dropped with the old sets. `w` is changed in place when they do.
export function completeBackfill(workouts: readonly Workout[], active: Active, w: Workout): Workout[] {
  const replaceId = active.backfill?.replaceId
  if (!replaceId) return insertChronological(workouts, w)
  const replaced = workouts.find(x => x.id === replaceId)
  if (replaced) {
    carryMedia(w, replaced)
    const old = (replaced.note || '').trim(),
      fresh = (w.note || '').trim()
    if (old && old !== fresh) w.note = fresh && !fresh.includes(old) ? `${old}\n${fresh}` : fresh || old
  }
  return insertChronological(
    workouts.filter(x => x.id !== replaceId),
    w
  )
}

// "Mark all sets done" while logging a past workout (#284). A session written down after the
// fact went as planned more often than not — a routine that is just a run is the case that asked
// for it — and ticking every box one by one to say so is the chore that leaves it unlogged. Both
// sides of a unilateral set are ticked, and each exercise gets the top weight that ticking its
// last set would have stamped. Returns new entries; the caller stores them.
export function markAllSetsDone<E extends Entry>(entries: readonly E[] | null | undefined): E[] {
  return (entries || []).map(entry => {
    // Skipped (cut-sets.ts): it was not done.
    if (isSkipped(entry)) return entry
    const sets = (entry.sets || []).map((s, i) =>
      isOff(entry, i)
        ? s // a warm-up passed over
        : isSideSet(s)
          ? syncSideAggregate({ ...s, sides: { L: { ...s.sides.L, done: true }, R: { ...s.sides.R, done: true } } })
          : { ...s, done: true }
    )
    const next: E = { ...entry, sets }
    next.topW = bestWeightForEntry(next) || null
    return next
  })
}
