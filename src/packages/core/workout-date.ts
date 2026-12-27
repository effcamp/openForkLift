// Moving a workout that is already in history to another date or start time.
//
// Nothing about what was lifted changes here: the sets, the volume and the notes are the
// record. What changes is when it happened — which means the history has to be re-filed in
// date order, the session has to keep the length it had, and the PR badges have to be
// re-derived, because "this was a personal record" is a claim about what came before it.
//
// Kept pure and separate from backfill.ts (which is about logging a session that never
// existed) so the date arithmetic and the badge surgery are testable without the UI.
import { insertChronological, backfillStart } from './backfill.ts'
import { bestWeightForEntry } from './history.ts'
import { beatsWeight } from './exercises.ts'
import { workoutTimes } from './heart-zones.ts'
import { instantAt, isDay, startOfDay } from './time.ts'
import type { Entry, ISODate, Millis, Workout } from './model.ts'

/** A saved workout as these edits read it: its day and times, and what it trained. */
type Saved = Pick<Workout, 'd' | 'start' | 'end'> & {
  id?: string | null
  entries?: Entry[]
  prs?: string[]
  [key: string]: unknown
}
type Ref = Partial<Saved> | null | undefined

// Before ids existed a workout was keyed for sync by its day and start time
// (packages/db/records.ts). That is exactly what this edit changes, so moving such a record would
// make it another one, and a backup's untouched copy would come in as a second workout. Freezing
// the old key as the id keeps every copy agreeing on which record this is.
export const legacySyncKey = (w: Ref): string => `${w?.d}|${w?.start}`

// `<input type="time">` wants the wall-clock start in the browser's zone — the same zone
// backfillStart() writes it in, so this round-trips.
export const startTimeOf = (w: Ref): string => {
  const d = new Date(w?.start || 0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// The app's own ids begin with the moment they were made (format.ts uid), and all through November 2026 that reads "mw"
// too. A workout logged live got its id as it began, so then the two moments are the same.
const beganWithItsId = (id: string, start: number, pausedMs: unknown): boolean =>
  Math.abs(parseInt(id.slice(0, 8), 36) - (start - (Number(pausedMs) || 0))) < 60000

// Whether a session's start was filled in, because whoever filed it knew only the day. An import (its id begins with
// "iw") and a session an assistant logged ("mw", log-workout.ts) then got 18:00, an export may have
// had the day as midnight, and an assistant's "just did it" was counted back from the moment it was told, which is no
// whole minute. The record doesn't say so itself, so a session of theirs that did begin at 18:00 counts as filled in too.
function startFilledIn(w: { id?: unknown; d?: unknown; start?: unknown; pausedMs?: unknown }): boolean {
  const { id, d, start } = w
  if (typeof id !== 'string' || !/^(iw|mw)/.test(id) || typeof start !== 'number' || !isDay(d)) return false
  if (beganWithItsId(id, start, w.pausedMs)) return false
  const midnight = startOfDay(d as ISODate)
  return (
    start === midnight ||
    start === instantAt(d as ISODate, '18:00') ||
    // The importer counted 18 hours from midnight, also on a day the clocks changed.
    start === midnight + 18 * 3600000 ||
    (id.startsWith('mw') && start % 60000 !== 0)
  )
}

/** When a saved session began and ended by the clock, its pauses in it; null when nobody ever said. */
export const knownTimes = (
  w: { id?: unknown; d?: unknown; start?: unknown; end?: unknown; pausedMs?: unknown } | null | undefined
): { start: Millis; end: Millis } | null => (w && !startFilledIn(w) ? workoutTimes(w) : null)

// Which workout an edit is about. Ids are the identity everywhere else, but a legacy record
// has none and `x.id === undefined` would happily match the wrong one, so it is compared by the
// key the sync gives it (packages/db/records.ts). That is also what a move or an edit
// freezes as its id — so a sheet still holding the copy from before that (the detail sheet, when
// a sync brings the frozen record in while it is open) still finds its workout.
const syncKeyOf = (w: Ref) => (w?.id != null ? w.id : legacySyncKey(w))
export const sameWorkout = (a: Ref, b: Ref): boolean => syncKeyOf(a) === syncKeyOf(b)

// The workout as it is after the move: same session, new position in time. The duration is
// carried rather than recomputed, so a session that ran 47 minutes still ran 47 minutes.
export function retimeWorkout<W extends Saved>(w: W, iso: ISODate, time: string): W {
  // Stored data may hold a null start: it subtracts as 0, as it always did.
  const duration = Math.max(0, ((w.end ?? w.start) as number) - (w.start as number))
  const start = backfillStart(iso, time)
  const moved: W = { ...w, d: iso, start, end: start + duration }
  // The time typed is when it began.
  delete moved.pausedMs
  if (w.id == null) moved.id = legacySyncKey(w)
  return moved
}

// `prs` is written once, at finish, against the all-time best (bestWeightFor) — which reads as
// chronological only because history normally grows forwards. Once a session moves, a badge it
// was given may no longer be true.
//
// The rule is deliberately asymmetric: a move can take a badge away from any session whose
// claim the new order breaks, but only the session that moved can gain one. Imported and
// backfilled history is filed with `prs: []` for every session on purpose, so awarding badges
// by pure chronology would make a year of imported workouts sprout trophies the user never
// earned the first time one date was nudged. Revoking a claim the order has falsified is a
// correction; handing out new ones is an invention.
//
// Only `exerciseIds` are reconsidered — every other badge in history is left exactly as it was.
export function rebuildPrHistory<W extends Saved>(
  workouts: W[],
  exerciseIds: readonly string[] | null | undefined,
  moved: W | null = null
): W[] {
  const ids = new Set(exerciseIds || [])
  if (!ids.size) return workouts
  const best = new Map<string, number>()
  return workouts.map(w => {
    const had = w.prs || []
    const kept: string[] = []
    let trains = false
    for (const e of w.entries || []) {
      if (!ids.has(e.id)) continue
      trains = true
      const top = bestWeightForEntry(e)
      // Leads everything dated before it. The running best grows whether or not a badge is
      // written, so a session that cannot gain one still raises the bar for the next. "Leads"
      // is the finish sheet's own test (beatsWeight): on an assistance machine the record is the
      // least help, so there a lighter load leads (issue #232).
      const leads = beatsWeight(e.id, top, best.get(e.id) || 0)
      if (leads) best.set(e.id, top)
      if (leads && (w === moved || had.includes(e.id))) kept.push(e.id)
    }
    if (!trains) return w
    const prs = [...new Set([...had.filter(id => !ids.has(id)), ...kept])]
    if (prs.length === had.length && prs.every((id, i) => id === had[i])) return w
    return { ...w, prs }
  })
}

// The history after a workout has been moved: the old copy is gone, the moved one sits where
// its new date and start time put it, and every exercise it touches has its badges rebuilt.
// Returns the new array, or `null` when there is nothing to move. The caller stores it.
export function moveWorkout<W extends Saved>(
  workouts: W[] | null | undefined,
  ref: Ref,
  iso: ISODate,
  time: string
): W[] | null {
  const list: W[] = Array.isArray(workouts) ? workouts : []
  const current = list.find(w => sameWorkout(w, ref))
  if (!current) return null
  const moved = retimeWorkout(current, iso, time)
  const filed = insertChronological(
    list.filter(w => w !== current),
    moved
  )
  return rebuildPrHistory(
    filed,
    (current.entries || []).map(e => e.id),
    moved
  )
}

// The longest a session can be said to have run: a day. Past that it is a typo (99999 read as
// 1666 hours), and a session ending weeks from now throws off every stat that sums time.
export const MAX_DURATION_MIN = 24 * 60

// Whether a session started on `iso` at `time` and running `minutes` would still be going on at
// `now`. Today's date with a later time passed the date check and filed the workout hours ahead.
export const endsInFuture = (iso: ISODate, time: string, minutes: unknown, now: number = Date.now()): boolean =>
  backfillStart(iso, time) + Math.max(0, Number(minutes) || 0) * 60000 > now

// How long a saved session ran, in whole minutes — what the duration row starts from. At least a
// minute, the way a logged past session is at least one (backfillEnd).
export const durationMinOf = (w: Ref): number =>
  Math.max(1, Math.round(Math.max(0, (w?.end ?? w?.start ?? 0) - (w?.start ?? 0)) / 60000))

// The history after a session's length is corrected — the workout nobody ended until they got
// home, and that now reads three hours. The start stays where it was and the end follows it;
// nothing else changes, since neither the order of history nor any badge depends on the length.
// Returns the new array, or `null` when the workout is not there or already runs that long.
export function setWorkoutDuration<W extends Saved>(
  workouts: W[] | null | undefined,
  ref: Ref,
  minutes: unknown
): W[] | null {
  const list: W[] = Array.isArray(workouts) ? workouts : []
  const current = list.find(w => sameWorkout(w, ref))
  const min = Math.min(MAX_DURATION_MIN, Math.max(1, Math.round(Number(minutes) || 0)))
  if (
    !current ||
    typeof current.start !== 'number' ||
    !Number.isFinite(current.start) ||
    (current.end != null && min === durationMinOf(current))
  )
    return null
  // A record from before ids is keyed by its day and start, and neither moves here.
  const edited = { ...current, end: current.start + min * 60000 }
  return list.map(w => (w === current ? edited : w))
}
