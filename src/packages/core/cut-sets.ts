// Sets cut for time (issue #475): an exercise skipped in a running session, and sets taken off one.
// Neither is a miss. A set left unticked still is: it was asked for and not done.
//
// A warm-up is only asked for until the work sets begin: one still open above a work set that is started is off, as
// if it was skipped (isOff). Nothing is written down for it, so unticking that work set brings it back. The finished
// workout keeps the row, unticked: the next session's warm-ups are read from it, and an edit or a late tap goes by its place.
//
// Two fields on an entry carry it:
//   skipped   on the running session only. Its open sets are off, but still there, so bringing the
//             exercise back brings them back as they were. Nothing that asks what is left to do
//             counts them (hasOpenSets, liveRows).
//   cut       how many planned sets were cut, on the running session and in the finished workout.
//             Only the sets progression reads: never a warm-up, a back-off set or one added on top.
//             Progression keeps weight and aim after a session with one (progression/sessions.ts).
import { heavyEnough } from './backoff.ts'
import { overTarget, rpeOf, rpeTargetOf } from './effort-target.ts'
import { isAssisted } from './exercises.ts'
import { hasCompletedWork, isWarmupRow } from './workout-model.ts'
import type { Entry, ExCfg, SetRow, State, Workout } from './model.ts'

type Rows = readonly SetRow[]
type Skippable = { skipped?: unknown; sets?: readonly (Pick<SetRow, 'done'> | null)[] | null } | null | undefined

export const isSkipped = (entry: Skippable): boolean => entry?.skipped === true

/**
 * Whether row `i` of a running session is no longer asked for while it is open: its exercise is skipped, or it is a
 * warm-up with a work set below it done, one side of it included. What was logged on such a row still counts.
 */
export const isOff = (entry: Skippable, i: number): boolean =>
  isSkipped(entry) ||
  (isWarmupRow(entry?.sets?.[i]) && !!entry?.sets?.some((s, k) => k > i && !isWarmupRow(s) && hasCompletedWork(s)))

/** Whether row `i` is still to do. */
export const isOpen = (entry: Skippable, i: number): boolean => !entry?.sets?.[i]?.done && !isOff(entry, i)

/** Whether an exercise of a running session still has a set to do. A skipped one has none. */
export const hasOpenSets = (entry: Skippable): boolean => !!entry?.sets?.some((_, i) => isOpen(entry, i))

/** The rows a finished workout keeps: all of them, or what was logged once the exercise is skipped. */
export const savedRows = (entry: Pick<Entry, 'sets' | 'skipped'> | null | undefined): SetRow[] =>
  isSkipped(entry) ? (entry?.sets ?? []).filter(hasCompletedWork) : (entry?.sets ?? [])

/** The rows a running session counts: those it saves, without the warm-ups passed over. */
export const liveRows = (entry: Pick<Entry, 'sets' | 'skipped'> | null | undefined): SetRow[] =>
  isSkipped(entry) ? savedRows(entry) : (entry?.sets ?? []).filter((set, i) => set.done || !isOff(entry, i))

/** The rows progression judges a session by: the warm-ups and the back-off sets after the top ones are not. */
export const judgedRows = (rows: Rows | null | undefined): SetRow[] =>
  (rows ?? []).filter(s => !isWarmupRow(s) && !s.backoff)

// A per-side hold is an L row and an R row that are one set (history.ts buildSets).
const count = (rows: Rows, done: boolean): number => {
  const n = (side?: string) => rows.filter(s => (!side || s.side === side) && (!done || s.done === true)).length
  if (!rows.some(s => s.side === 'L' || s.side === 'R')) return n()
  return done ? Math.min(n('L'), n('R')) : Math.max(n('L'), n('R'))
}

/** How many sets the session asked for, as progression counts them; null when it did not say. */
export function plannedSetCount(entry: Pick<Entry, 'target'> | null | undefined): number | null {
  const target = entry?.target
  if (target?.intensifier?.type === 'restpause') return 1
  if (Array.isArray(target?.rowReps) && target.rowReps.length) return target.rowReps.length
  return target?.sets && target.sets > 0 ? target.sets : null
}

const setCut = (entry: Entry, n: number): void => {
  if (n > 0) entry.cut = n
  else delete entry.cut
}

/**
 * Notes that `gone` was taken off a running entry whose rows are now `entry.sets`. A set beyond the plan
 * is no cut, so the count never goes past what the plan has more than the rows.
 */
export function noteCut(entry: Entry, gone: Rows): void {
  const was = Number(entry.cut) || 0
  const short = (plannedSetCount(entry) ?? Infinity) - count(judgedRows(entry.sets), false)
  setCut(entry, Math.min(was + count(judgedRows(gone), false), short))
}

/**
 * The cut of an entry as its workout is saved: the sets taken off, and the open ones of a skipped
 * exercise. Never more than the plan has over what is there, so a set added back takes its cut with it.
 * `edited`: a saved workout being edited, whose rows were already gone through once.
 */
export function finishedCut(entry: Entry, edited: boolean = false): number {
  const rows = judgedRows(entry.sets)
  const skipped = isSkipped(entry)
  const done = count(rows, true)
  const all = count(rows, false)
  const cut = (Number(entry.cut) || 0) + (skipped ? all - done : 0)
  return Math.max(0, Math.min(cut, (plannedSetCount(entry) ?? Infinity) - (skipped || edited ? done : all)))
}

/** The session with every set still open cut, for whoever ran out of time. */
export const withOpenSetsCut = (active: Workout): Workout => ({
  ...active,
  entries: active.entries.map(entry => (hasOpenSets(entry) ? { ...entry, skipped: true } : entry))
})

/* ---------- short on time (short-session.ts) and easy (easy-session.ts) ---------- */

/** Whether a workout, running or saved, was done short on time. */
export const isShort = (w: { short?: unknown } | null | undefined): boolean => Number(w?.short) > 0

/** Whether a workout, running or saved, was made easy for the day (easy-session.ts). */
export const isEasy = (w: { easy?: unknown } | null | undefined): boolean => w?.easy === true

/**
 * Whether a short workout says nothing about an exercise's next targets: a set was cut, or not everything asked for
 * was done. One fresh set to failure is no measure of three, and a rushed one no miss. Only an exercise done
 * in full counts, and that can only help. The same goes for an easy workout (easy-session.ts), where an exercise that
 * was made easier never counts, and one whose top set came back after lighter sets were done only as far as they were at
 * their planned weight. In every other workout the session speaks for itself.
 */
export function saysNothing(w: { short?: unknown; easy?: unknown } | null | undefined, entry: Entry): boolean {
  if (entry.easy === true) return true
  if (!isShort(w) && !isEasy(w)) return false
  if ((Number(entry.cut) || 0) > 0) return true
  const rows = judgedRows(entry.sets)
  const asked = entry.target ?? {}
  // Cardio and carries have no aim that being short on time would show in, so there they never count. In an easy
  // workout one that kept its plan was finished before the rest was made easy, and does.
  const paced = (s: SetRow): boolean =>
    isShort(w) ? s.min == null && s.m == null : (s.min ?? 0) >= (asked.min ?? 0) && (s.m ?? 0) >= (asked.m ?? 0)
  const met = (s: SetRow, k: number): boolean =>
    s.done === true &&
    paced(s) &&
    (s.r == null || s.r >= repsAsked(asked, k)) &&
    (s.sec == null || s.sec >= (asked.sec ?? 0))
  return (
    count(rows, false) < (plannedSetCount(entry) ?? 1) ||
    !rows.every(met) ||
    lighterThanAsked(entry, rows) ||
    (isEasy(w) && !steppedDown(entry, rows))
  )
}

// A step is stored as the other unit's usual one (units.ts convertStep), so for an exercise in a unit of its own it is up
// to a tenth off what the sets are apart: 2.5 kg is 5 lb there, not 5.5. A set that was too light is a whole step off.
const STEP_SLACK = 0.15

// Whether the sets of a plan that steps down were at the weight of their step, as progression reads them.
function steppedDown(entry: Entry, rows: Rows): boolean {
  const asked = rows.slice(0, plannedSetCount(entry) ?? rows.length)
  const rpe = rpeOf(asked.find(s => !s.failure && rpeOf(s) != null))
  return asked.every(heavyEnough(entry, asked, overTarget(rpe, rpeTargetOf(entry.target)), 0, STEP_SLACK))
}

/**
 * Whether what a workout says about an exercise is passed over as if it had never been done: an easy one is no reason to
 * change the next targets, and no last time either. Records, volume and the week do count it.
 */
export const leavesNoTrace = (w: { easy?: unknown } | null | undefined, entry: Entry): boolean =>
  entry.easy === true || (isEasy(w) && saysNothing(w, entry))

/** `S` without what leaves no trace, for whatever works the next targets out of the whole log. The very same one when there is none. */
export function withoutTraceless<T extends Partial<State>>(S: T): T {
  if (!S.workouts?.some(w => isEasy(w))) return S
  return {
    ...S,
    workouts: S.workouts.map(w =>
      isEasy(w) ? { ...w, entries: w.entries.filter(entry => !leavesNoTrace(w, entry)) } : w
    )
  }
}

function repsAsked(asked: ExCfg, k: number): number {
  const own = asked.rowReps?.[k] ?? asked.pyramid?.[k]
  return own === 'max' ? 0 : (own ?? asked.reps ?? 0)
}

// By the heaviest set, as progression reads a session: the ones after it may be planned lighter.
function lighterThanAsked(entry: Entry, rows: Rows): boolean {
  const weight = Number(entry.target?.weight) || 0
  const done = rows.map(s => Number(s.w) || 0)
  if (!(weight > 0) || !done.length) return false
  // Weights are rounded when an exercise has a unit of its own, so a hair less is not lighter.
  return isAssisted(entry) ? Math.min(...done) > weight * 1.01 : Math.max(...done) < weight * 0.99
}
