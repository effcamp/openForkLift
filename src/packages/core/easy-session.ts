// "Easy session" (issue #549): a planned workout made easier for today, with the heavy top set left to you.
//
//   a top set with lighter sets after it   the lighter sets as planned, the top set optional: one tap brings it back
//   every other lift                       10% lighter, and one work set fewer (never fewer than one)
//   everywhere                             nothing to failure: no failure marks, drops or rest-pause
//
// Cardio, circuits, holds, carries, stretches and routines kept out of progression are as heavy as planned. How long
// it takes is short-session.ts's question, asked after this one: easy decides how heavy, short how long.
//
// The optional set is taken out of the rows and waits in `entry.optional`, so whatever asks what is left to do
// (the timers, the notification, an older version of the app) sees only the sets that are planned. `entry.easy` marks
// what was made easier: such an exercise leaves no trace in the next targets (cut-sets.ts leavesNoTrace).
import { hasOpenSets, isSkipped, noteCut } from './cut-sets.ts'
import { backoffSetWeight } from './effort-target.ts'
import { exView, storedEntry, viewEntry } from './ex-unit.ts'
import { beatsWeight, isAssisted } from './exercises.ts'
import { barFloor, liveReramp, modeOf, supersetUnits, type Unit } from './history.ts'
import { isSoftEx } from './lift-kind.ts'
import type { Entry, SetRow, State } from './model.ts'
import { dropGrid } from './plates.ts'
import { addStep, weightIncrement } from './progression/steps.ts'
import { withoutFailure } from './short-session.ts'
import { hasCompletedWork, isSideSet, isWarmupRow, syncSideAggregate } from './workout-model.ts'

type Profile = Partial<State>

/** How much lighter a lift without a top set is, in percent. */
export const EASY_PCT = 10
/** How far a top set has to stand above the others, where the plan itself doesn't name it. */
const STANDS_OUT = 0.95

const isWork = (row: SetRow): boolean => !isWarmupRow(row)
const loadOf = (row: SetRow | undefined): number => Number(row?.w) || 0

/**
 * The top sets of an exercise that has lighter ones as well, as its plan says it: the sets before the back-off sets,
 * the first one of a plan that steps down, a pyramid's heaviest. Rows without such a plan (freestyle, "like last time")
 * have one when a single set clearly stands above the rest.
 */
function topSetsOf(entry: Entry): SetRow[] {
  const work = entry.sets.filter(isWork)
  if (work.some(s => s.backoff)) return work.filter(s => !s.backoff)
  const ref = { id: entry.id, target: entry.target }
  const [first, ...rest] = work
  if (!first || !rest.length) return []
  const top = rest.reduce((a, b) => (beatsWeight(ref, loadOf(b), loadOf(a)) ? b : a), first)
  const others = work.filter(s => s !== top).map(loadOf)
  if (!(loadOf(top) > 0) || others.some(w => !(w > 0) || !beatsWeight(ref, loadOf(top), w))) return []
  const planned = Number(entry.target?.backoffStep) > 0 || !!entry.target?.pyramid?.length
  const near = (w: number): boolean => Math.min(w, loadOf(top)) > Math.max(w, loadOf(top)) * STANDS_OUT
  return planned || !others.some(near) ? [top] : []
}

// 10% off, on a weight you can load. On an assistance machine that is 10% more help.
function lighterRow(S: State, entry: Entry): (row: SetRow) => SetRow {
  const cfg = { ...entry.target, id: entry.id }
  const step = weightIncrement(cfg, S.unit)
  const grid = dropGrid(S, cfg)
  const floor = barFloor(S, entry.id)
  const less = (w: SetRow['w']): SetRow['w'] => {
    if (!(Number(w) > 0)) return w
    if (!isAssisted(cfg)) return backoffSetWeight(w, EASY_PCT, grid, floor)
    return addStep(Number(w), Math.max(1, Math.round((Number(w) * EASY_PCT) / 100 / step)) * step, step)
  }
  return ({ rpeFrom: _from, ...row }) =>
    isSideSet(row)
      ? syncSideAggregate({
          ...row,
          sides: { L: { ...row.sides.L, w: less(row.sides.L.w) }, R: { ...row.sides.R, w: less(row.sides.R.w) } }
        })
      : { ...row, w: less(row.w) }
}

const easesLoad = (entry: Entry): boolean =>
  entry.noProg !== true && !isSoftEx(entry.id) && modeOf({ ...entry.target, id: entry.id }) === 'reps'

function eased(S: State, entry: Entry): Entry {
  const isOpen = (row: SetRow): boolean => isWork(row) && !hasCompletedWork(row)
  const plain = (rows: readonly SetRow[]): SetRow[] => rows.map(row => (isOpen(row) ? withoutFailure(entry, row) : row))
  const out: Entry = { ...entry, easy: true }
  if (!easesLoad(entry)) return { ...out, sets: plain(entry.sets) }
  const work = entry.sets.filter(isWork)
  // Back-off sets whose top set was taken out are light already.
  if (work.every(row => row.backoff)) return { ...out, sets: plain(entry.sets) }
  const tops = topSetsOf(entry)
  if (tops.length && tops.length < work.length) {
    const waiting = tops.filter(isOpen)
    // With the top set done, nothing is lighter than planned: the exercise still counts.
    if (!waiting.length) return { ...entry, sets: plain(entry.sets) }
    const at = work.findIndex(row => waiting.includes(row))
    out.sets = plain(entry.sets.filter(row => !waiting.includes(row)))
    out.optional = { at, sets: waiting }
    noteCut(out, waiting)
    return out
  }
  const last = work.length > 1 ? work.findLast(isOpen) : undefined
  const lighter = lighterRow(S, entry)
  const left = plain(entry.sets.filter(row => row !== last)).map(row => (isOpen(row) ? lighter(row) : row))
  const cfg = { ...entry.target, id: entry.id }
  out.sets = liveReramp(left, dropGrid(S, cfg), barFloor(S, entry.id), isAssisted(cfg))
  noteCut(out, last ? [last] : [])
  return out
}

/** One exercise made easier. Only what is still open changes; one with nothing open, or made easier before, stays as it is. */
export function easeEntry<E extends Entry>(S: Profile, entry: E): E {
  const { skipped, ...back } = entry as Entry
  // Skipped by you: it stays that way, and comes back easy.
  if (entry.easy === true || !hasOpenSets(back)) return entry
  const view = exView(S as State, entry.id)
  const was = viewEntry(S, back)
  const easier = eased(view, was)
  if (!easier.easy && JSON.stringify(easier.sets) === JSON.stringify(was.sets)) return entry
  const out = storedEntry(S, easier, back)
  return (isSkipped(entry) ? { ...out, skipped } : out) as E
}

export interface EasyOptions {
  /** Whether a superset runs on the clock (the app's lib/circuit.ts): a circuit stays as planned. */
  clocked: (entries: Entry[], unit: Unit) => boolean
}

/** The easy version of `entries`, which are left as they are. */
export function easySession<E extends Entry>(S: Profile, entries: readonly E[], { clocked }: EasyOptions): E[] {
  const onClock = new Set(
    supersetUnits(entries)
      .filter(u => clocked([...entries], u))
      .flat()
  )
  return entries.map((e, idx) => {
    if (!onClock.has(idx)) return easeEntry(S, e)
    return e.easy === true || !hasOpenSets(e) ? e : { ...e, easy: true }
  })
}

/** The optional sets back in their place, with their planned weight and reps. The exercise then counts like any other. */
export function bringBack<E extends Entry>(entry: E): E {
  const { optional, easy: _easy, ...rest } = entry as Entry
  if (!optional?.sets?.length) return entry
  const work = rest.sets.flatMap((row, i) => (isWork(row) ? [i] : []))
  const at = work[optional.at] ?? rest.sets.length
  const out: Entry = { ...rest, sets: [...rest.sets.slice(0, at), ...optional.sets, ...rest.sets.slice(at)] }
  noteCut(out, [])
  return out as E
}

/**
 * Gives a running exercise `sets` for its rows, with the optional set staying where it was among them: before the first
 * set still there that came after it, or else at the end.
 */
export function replaceRows(entry: Entry, sets: SetRow[]): void {
  const { optional } = entry
  if (optional) {
    const work = sets.filter(isWork)
    const next = entry.sets
      .filter(isWork)
      .slice(optional.at)
      .find(row => work.includes(row))
    entry.optional = { ...optional, at: next ? work.indexOf(next) : work.length }
  }
  entry.sets = sets
}

/** Whether the open sets of an exercise are to stop about three reps short, to say so beside them. */
export const stopsEarly = (entry: Entry): boolean =>
  entry.easy === true &&
  !entry.target?.sgCircuit &&
  !isSoftEx(entry.id) &&
  modeOf({ ...entry.target, id: entry.id }) === 'reps' &&
  hasOpenSets(entry)
