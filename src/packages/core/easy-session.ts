// "Easy session" (issue #549): a planned workout made easier for today, with the heavy top set left to you.
//
//   a top set with lighter sets after it   the lighter sets, the top set optional: one tap brings it back
//   every other lift                       10% lighter, and one work set fewer (never fewer than one)
//   everywhere                             nothing to failure: no failure marks, drops or rest-pause
//
// It starts from the lighter of today's plan and the same set last time, so a planned step up is never in it.
//
// Cardio, circuits, holds, carries, stretches and routines kept out of progression are as heavy as planned. How long
// it takes is short-session.ts's question, asked after this one: easy decides how heavy, short how long.
//
// The optional set is taken out of the rows and waits in `entry.optional`, so whatever asks what is left to do
// (the timers, the notification, an older version of the app) sees only the sets that are planned. `entry.easy` marks
// what was made easier: such an exercise leaves no trace in the next targets (cut-sets.ts leavesNoTrace).
import { sessionHistory } from './backfill.ts'
import { hasOpenSets, isSkipped, noteCut } from './cut-sets.ts'
import { entryDbLoad, historyAs } from './dumbbells.ts'
import { backoffSetWeight } from './effort-target.ts'
import { exView, storedEntry, viewEntry } from './ex-unit.ts'
import { beatsWeight, betterWeight, isAssisted } from './exercises.ts'
import { barFloor, isBw, lastEntryFor, liveReramp, modeOf, supersetUnits, type Unit } from './history.ts'
import { isSoftEx } from './lift-kind.ts'
import type { Entry, SetRow, State } from './model.ts'
import { dropGrid } from './plates.ts'
import { addStep, weightIncrement } from './progression/steps.ts'
import { withoutFailure } from './short-session.ts'
import { hasCompletedWork, isSideSet, isWarmupRow, syncSideAggregate, WEIGHT_ORIGIN_MANUAL } from './workout-model.ts'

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

type Weight = SetRow['w']
type Side = 'L' | 'R'

/**
 * `row` with `change` made to its weight, or to that of each side. A weight that changes is no longer one an RPE target
 * set, nor one typed by hand: only a weight typed after this is your own (bringBack).
 */
function withWeight(row: SetRow, change: (w: Weight, side?: Side) => Weight): SetRow {
  const changed = (r: SetRow, side?: Side): SetRow => {
    const w = change(r.w, side)
    if (w === r.w) return r
    const { rpeFrom: _from, weightOrigin: _origin, ...rest } = r
    return { ...rest, w }
  }
  if (!isSideSet(row)) return changed(row)
  return syncSideAggregate({ ...row, sides: { L: changed(row.sides.L, 'L'), R: changed(row.sides.R, 'R') } })
}

/**
 * Each work set at the lighter of its plan and what the same set was last time, on an assistance machine the one with
 * more help. Back-off sets go by the back-off sets of last time, where it had any. Once sets were taken off, a set's
 * place says nothing any more, and it goes by the heaviest one.
 */
function noStepUp(S: State, entry: Entry): (row: SetRow) => SetRow {
  const cfg = { ...entry.target, id: entry.id }
  const last = lastEntryFor(historyAs(sessionHistory(S), entry.id, entryDbLoad(entry)), entry.id, entry.rid)
  const lifted = (last?.sets ?? []).filter(row => Number(row.r) > 0)
  if (!lifted.length) return row => row
  const work = entry.sets.filter(isWork)
  const heaviest = (rows: readonly SetRow[]): SetRow | undefined =>
    rows.find(row => loadOf(row) === rows.map(loadOf).reduce((a, b) => betterWeight(cfg, a, b)))
  const sameSet = (row: SetRow): SetRow | undefined => {
    const alike = (s: SetRow): boolean => !s.backoff === !row.backoff
    const own = lifted.filter(alike)
    const [then, now] = own.length ? [own, work.filter(alike)] : [lifted, work]
    return Number(entry.cut) > 0 ? heaviest(then) : (then[now.indexOf(row)] ?? then.at(-1))
  }
  const grid = dropGrid(S, cfg)
  const lower = (w: Weight, was: number): Weight => {
    if (isAssisted(cfg)) return was > (Number(w) || 0) ? was : w
    // No weight is none logged, but on a bodyweight exercise it is one done without any added.
    if (!(Number(w) > was) || !(was > 0 || isBw(cfg))) return w
    return was > 0 && typeof grid === 'function' ? Math.min(Number(w), grid(was)) : was
  }
  return row => {
    const was = sameSet(row)
    return withWeight(row, (w, side) => lower(w, loadOf(side && isSideSet(was) ? was.sides[side] : was)))
  }
}

// 10% off, on a weight you can load. On an assistance machine that is 10% more help.
function lighterRow(S: State, entry: Entry): (row: SetRow) => SetRow {
  const cfg = { ...entry.target, id: entry.id }
  const step = weightIncrement(cfg, S.unit)
  const grid = dropGrid(S, cfg)
  const floor = barFloor(S, entry.id)
  const less = (w: Weight): Weight => {
    if (!(Number(w) > 0)) return w
    if (!isAssisted(cfg)) return backoffSetWeight(w, EASY_PCT, grid, floor)
    return addStep(Number(w), Math.max(1, Math.round((Number(w) * EASY_PCT) / 100 / step)) * step, step)
  }
  return ({ rpeFrom: _from, ...row }) => withWeight(row, less)
}

const weightsOf = (row: SetRow): Weight[] => (isSideSet(row) ? [row.sides.L.w, row.sides.R.w] : [row.w])

// The planned weight of every set beside the one it has now, for bringBack; nothing when they are the same.
function plannedWeights(now: readonly SetRow[], plan: readonly SetRow[]): { w: number; from: number }[] {
  const planned = plan.flatMap(weightsOf)
  const pairs = now.flatMap(weightsOf).map((w, i) => ({ w: Number(w) || 0, from: Number(planned[i]) || 0 }))
  return pairs.some(p => p.w !== p.from) ? pairs : []
}

const easesLoad = (entry: Entry): boolean =>
  entry.noProg !== true && !isSoftEx(entry.id) && modeOf({ ...entry.target, id: entry.id }) === 'reps'

function eased(S: State, entry: Entry): Entry {
  const isOpen = (row: SetRow): boolean => isWork(row) && !hasCompletedWork(row)
  const plain = (rows: readonly SetRow[]): SetRow[] => rows.map(row => (isOpen(row) ? withoutFailure(entry, row) : row))
  const out: Entry = { ...entry, easy: true }
  if (!easesLoad(entry)) return { ...out, sets: plain(entry.sets) }
  const work = entry.sets.filter(isWork)
  const capped = noStepUp(S, entry)
  const cap = (row: SetRow): SetRow => (isOpen(row) ? capped(row) : row)
  // Back-off sets whose top set was taken out are light already.
  if (work.every(row => row.backoff)) return { ...out, sets: plain(entry.sets.map(cap)) }
  const tops = topSetsOf(entry)
  if (tops.length && tops.length < work.length) {
    const waiting = tops.filter(isOpen)
    // With the top set done it is a normal exercise, as planned, the same as one whose top set was brought back.
    if (!waiting.length) return { ...entry, sets: plain(entry.sets) }
    const at = work.findIndex(row => waiting.includes(row))
    const rest = entry.sets.filter(row => !waiting.includes(row))
    const light = rest.map(cap)
    const lighter = plannedWeights(light.filter(isWork), rest.filter(isWork))
    out.sets = plain(light)
    out.optional = { at, sets: waiting, ...(lighter.length ? { lighter } : {}) }
    noteCut(out, waiting)
    return out
  }
  const last = work.length > 1 ? work.findLast(isOpen) : undefined
  const lighter = lighterRow(S, entry)
  const left = plain(entry.sets.filter(row => row !== last).map(row => (isOpen(row) ? lighter(capped(row)) : row)))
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

// The sets still open at their planned weight. One you gave a weight of your own keeps it.
function asPlanned(sets: readonly SetRow[], lighter: readonly { w: number; from: number }[]): SetRow[] {
  const left = [...lighter]
  const planOf = (w: Weight): Weight => {
    const i = left.findIndex(p => p.w === (Number(w) || 0))
    // A copy of a set goes by the one it was made of.
    const pair = i < 0 ? lighter.findLast(p => p.w === (Number(w) || 0)) : left.splice(i, 1)[0]
    return pair && pair.from !== pair.w ? pair.from : w
  }
  const back = (row: SetRow): SetRow => {
    // Done sets are gone through as well, so each one after them finds its own.
    const plan = planOf(row.rpeFrom ?? row.w)
    if (row.done || row.weightOrigin === WEIGHT_ORIGIN_MANUAL) return row
    // Made lighter since, for a set that was harder than planned: it stays so, under its own plan.
    return row.rpeFrom == null ? { ...row, w: plan } : { ...row, rpeFrom: Number(plan) }
  }
  return sets.map(row => {
    if (!isWork(row)) return row
    if (!isSideSet(row)) return back(row)
    return syncSideAggregate({ ...row, sides: { L: back(row.sides.L), R: back(row.sides.R) } })
  })
}

/**
 * The optional sets back in their place, with their planned weight and reps, and the lighter ones still open as planned
 * too: a plan that steps down is only done with every set at its weight. The exercise then counts like any other.
 */
export function bringBack<E extends Entry>(entry: E): E {
  const { optional, easy: _easy, ...rest } = entry as Entry
  if (!optional?.sets?.length) return entry
  if (optional.lighter?.length) rest.sets = asPlanned(rest.sets, optional.lighter)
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
