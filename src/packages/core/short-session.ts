// "Short on time" (issue #476): a quick version of a session that keeps your strength and your stats.
//
//   cardio        the walks at the start and end go first
//   main lifts    one top set at the planned weight, never lighter, stopping with a rep or two left
//   accessories   one set each, to failure
//   still long    accessories go, the last in the routine first, keeping a leg, a push and a pull exercise
//
// An exercise made easy before (easy-session.ts) gets one of its easy sets, never one to failure. Exercises keep
// their own warm-up sets. A group on the clock (a circuit, an AMRAP) has no single sets to keep: it
// stays as planned or goes as a whole. What goes is skipped or cut the way you would do it by hand
// (cut-sets.ts), so a tap brings it back and nothing counts as missed. What a short workout then says about the
// next targets is in progression/sessions.ts.
//
// Pure: the preview and the start use the same entries. How long they take is asked of the caller, since a
// session about to start and one that is running are counted differently (time-left.ts).
import { usesBar } from './bar.ts'
import { hasOpenSets, isSkipped, noteCut } from './cut-sets.ts'
import { beatsWeight, exerciseOf, isAssisted } from './exercises.ts'
import { modeOf, setSpanAt, supersetUnits, type Unit } from './history.ts'
import { isCompoundEx, isSoftEx, liftKindOf } from './lift-kind.ts'
import type { Entry, SetRow, State } from './model.ts'
import { musclesOf } from './muscles.ts'
import { hasCompletedWork, isSideSet, isWarmupRow, syncSideAggregate } from './workout-model.ts'

type Profile = Partial<State>
type Indexed = Pick<Entry, 'id' | 'target'>

/** The minutes offered before a workout, and the minutes left offered during one. */
export const SHORT_CHOICES: readonly number[] = [30, 45, 60]
export const SHORT_CHOICES_LEFT: readonly number[] = [15, 30, 45]

/* ---------- main lift or accessory ---------- */

// The patterns with a loaded bar on you or over you: the lifts no one should be told to fail.
const HEAVY_PATTERNS = new Set(['squat', 'hinge', 'lunge', 'horizontal-push', 'vertical-push', 'olympic'])
// Without a pattern the name decides, and in doubt a bar is heavy: only a row or a hip thrust can be let go of.
const LETS_GO = /\brow\b|hip thrust|glute bridge/i
const HEAVY_ALL_THE_SAME = /squat|clean/i

/**
 * Whether a short session treats an exercise as a main lift: your own say (lift-kind.ts), else a compound lift with
 * a bar on you or over you. Narrower than isMainLift, which also gives a pull-up or a machine press its longer
 * rest: those are safe to take to failure.
 */
export function isHeavyLift(S: Profile, id: string): boolean {
  const own = liftKindOf(S, id)
  if (own) return own === 'main'
  const ex = exerciseOf(id)
  if (!ex || !usesBar(ex) || !isCompoundEx(id)) return false
  return ex.pt ? HEAVY_PATTERNS.has(ex.pt) : !LETS_GO.test(ex.n) || HEAVY_ALL_THE_SAME.test(ex.n)
}

/* ---------- leg, push, pull ---------- */

type Movement = 'leg' | 'push' | 'pull'
const MOVEMENT_OF: Partial<Record<string, Movement>> = {
  quadriceps: 'leg',
  hamstring: 'leg',
  gluteal: 'leg',
  adductors: 'leg',
  chest: 'push',
  'front-delts': 'push',
  'side-delts': 'push',
  triceps: 'push',
  lats: 'pull',
  'upper-back': 'pull',
  trapezius: 'pull',
  'rear-delts': 'pull',
  biceps: 'pull'
}

function movementOf(id: string): Movement | null {
  const [main] = Object.entries(musclesOf(exerciseOf(id))).sort((a, b) => b[1] - a[1])
  return (main && MOVEMENT_OF[main[0]]) ?? null
}

// The exercises each movement can be kept by: its compound lifts, or whatever there is without one.
function keepersOf(entries: readonly Entry[]): Set<number>[] {
  const groups = new Map<Movement, number[]>()
  entries.forEach((e, idx) => {
    const movement = isSkipped(e) ? null : movementOf(e.id)
    if (movement) groups.set(movement, [...(groups.get(movement) ?? []), idx])
  })
  return [...groups.values()].map(all => {
    const compounds = all.filter(idx => isCompoundEx(entries[idx]?.id))
    return new Set(compounds.length ? compounds : all)
  })
}

/* ---------- one set ---------- */

const isCardioEntry = (e: Indexed): boolean => modeOf({ ...e.target, id: e.id }) === 'cardio'
const repsOf = (e: Indexed): number => Math.max(1, Number(e.target?.reps) || 1)

// The set that stays: the heaviest one (on an assistance machine the least help), the first of equals.
function topSetAt({ id, sets, target }: Entry, work: readonly number[]): number {
  const load = (i: number): number => Number(sets[i]?.w) || 0
  const ref = { id, target }
  // No help at all is the hardest an assistance machine gets.
  const beats = (i: number, top: number): boolean =>
    isAssisted(ref) && !(load(top) > 0) ? false : beatsWeight(ref, load(i), load(top))
  return work.reduce((top, i) => (beats(i, top) ? i : top), work[0] ?? 0)
}

// A top set stopped short of failure: no failure mark, no drops, no bursts after it, no "as many as you can".
function straight(row: SetRow, reps: number): SetRow {
  const { failure: _failure, max, act: _act, type, drops, clusters, ...rest } = row
  // Clusters are planned rests inside the set, not a way to fail it.
  if (row.cluster) return { ...rest, type: type ?? 'restpause', ...(clusters ? { clusters } : {}) }
  const r = clusters?.length || (max && !row.r) ? reps : row.r
  return drops || clusters || max ? { ...rest, r } : { ...rest, r: row.r }
}

/** A set as an easy one or a top set is done: the planned weight and reps, and nothing to failure. */
export function withoutFailure(entry: Entry, row: SetRow): SetRow {
  if (row.sec != null || row.m != null) {
    const { failure: _failure, ...rest } = row
    return rest
  }
  if (!isSideSet(row)) return straight(row, repsOf(entry))
  const reps = repsOf(entry) / 2
  return syncSideAggregate({
    ...straight(row, repsOf(entry)),
    sides: { L: straight(row.sides.L, Math.ceil(reps)), R: straight(row.sides.R, Math.floor(reps)) }
  })
}

// Failure is for hard work: not a stretch, a carry, or a routine kept out of progression (rehab, a deload week).
const toFailure = (entry: Entry): boolean =>
  entry.noProg !== true && !isSoftEx(entry.id) && ['reps', 'time'].includes(modeOf({ ...entry.target, id: entry.id }))

// One exercise with one work set left to do. With one done already, none: that was it.
function toOneSet(S: Profile, entry: Entry): Entry {
  const { sets } = entry
  const work = sets.flatMap((row, i) => (isWarmupRow(row) ? [] : [i]))
  // The other side of a hold with one side done belongs to that set, so it is not an open one.
  const halfDone = (i: number): boolean => {
    const [at, n] = setSpanAt(sets, i)
    return n > 1 && sets.slice(at, at + n).some(hasCompletedWork)
  }
  const open = work.filter(i => !hasCompletedWork(sets[i]) && !halfDone(i))
  if (!open.length) return entry
  const heavy = isHeavyLift(S, entry.id)
  // A main lift that builds up to its heaviest set still gets it.
  const top = topSetAt(entry, work)
  const keep = open.length === work.length || (heavy && open.includes(top)) ? top : -1
  const [from, n] = keep < 0 ? [-1, 0] : setSpanAt(sets, keep)
  const kept = (i: number): boolean => i >= from && i < from + n
  const gone = sets.filter((_row, i) => open.includes(i) && !kept(i))
  // Made easy first (easy-session.ts): it is as heavy and as hard as that left it.
  const mark = (row: SetRow): SetRow =>
    entry.easy ? row : heavy ? withoutFailure(entry, row) : toFailure(entry) ? { ...row, failure: true } : row
  const out: Entry = {
    ...entry,
    sets: sets.flatMap((row, i) => {
      if (kept(i)) return [mark(row)]
      // With its work sets done, a warm-up left open has nothing to warm up for.
      return gone.includes(row) || (keep < 0 && isWarmupRow(row) && !hasCompletedWork(row)) ? [] : [row]
    })
  }
  noteCut(out, gone)
  return out
}

/* ---------- the session ---------- */

export interface ShortOptions {
  /** The minutes there are. */
  minutes: number
  /** How long the entries take as they stand, in minutes (time-left.ts). */
  estimate: (entries: Entry[]) => number
  /** Whether a superset runs on the clock (the app's lib/circuit.ts). */
  clocked: (entries: Entry[], unit: Unit) => boolean
}

const skip = (entry: Entry): Entry => (hasOpenSets(entry) ? { ...entry, skipped: true } : entry)

/**
 * The short version of `entries`, which are left as they are. Only what is still open changes. An exercise that went
 * is `skipped`, with the one set it comes back with. It may still take longer than asked: main lifts, and one leg,
 * push and pull exercise, never go by themselves.
 */
export function shortSession<E extends Entry>(S: Profile, entries: readonly E[], opts: ShortOptions): E[] {
  const units = supersetUnits(entries)
  const clocks = units.filter(u => opts.clocked([...entries], u))
  const onClock = (idx: number): Unit | undefined => clocks.find(u => u.includes(idx))
  const lifting = entries.some(e => !isCardioEntry(e) && !isSoftEx(e.id))
  const goes = (e: Entry, idx: number): boolean =>
    lifting && isCardioEntry(e) && !units.some(u => u.length > 1 && u.includes(idx))

  const out: Entry[] = entries.map((e, idx) => {
    // Skipped by you earlier: it stays that way, and comes back with one set like the rest.
    if (isSkipped(e) && !e.sets.some(hasCompletedWork)) {
      if (onClock(idx) || isCardioEntry(e)) return e
      const { skipped: _skipped, ...back } = e as Entry
      return { ...toOneSet(S, back), skipped: true }
    }
    if (!hasOpenSets(e)) return e
    if (goes(e, idx)) return skip(e)
    return onClock(idx) || isCardioEntry(e) ? e : toOneSet(S, e)
  })

  const keepers = keepersOf(out)
  const canGo = (idx: number): boolean => {
    const e = out[idx]
    if (!e || isHeavyLift(S, e.id)) return false
    return keepers.every(k => !k.has(idx) || [...k].some(other => other !== idx && !isSkipped(out[other])))
  }
  for (let idx = out.length - 1; idx >= 0 && opts.estimate(out) > opts.minutes; idx--) {
    const unit = onClock(idx) ?? [idx]
    if (unit.some(i => hasOpenSets(out[i])) && unit.every(canGo))
      for (const i of unit) {
        const e = out[i]
        if (e) out[i] = skip(e)
      }
  }
  return out as E[]
}

/** What the one set of an exercise in a short workout asks for, to say so beside it; null when it says nothing. */
export function shortAim(S: Profile, entry: Entry): 'top' | 'failure' | null {
  if (entry.easy) return null
  const work = entry.sets.filter(s => !isWarmupRow(s))
  const sets = work.filter(s => s.side !== 'R').length
  if (sets !== 1 || entry.target?.sgCircuit || isCardioEntry(entry)) return null
  if (isHeavyLift(S, entry.id)) return modeOf({ ...entry.target, id: entry.id }) === 'reps' ? 'top' : null
  return work.some(s => s.failure === true) ? 'failure' : null
}
