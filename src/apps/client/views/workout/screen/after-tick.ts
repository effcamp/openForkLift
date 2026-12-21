// What a ticked set leads to: which rest starts, and which exercise is next.
import { hasOpenSets } from '@forklift/core/cut-sets'
import { setSpanAt, supersetUnits } from '@forklift/core/history'
import type { SetRow } from '@forklift/core/model'
import { pyramidRestFor } from '@forklift/core/pyramid'
import { defaultRest } from '@forklift/core/rest-defaults'
import {
  nextUnfinishedUnit,
  ownSetRest,
  restAfterSet,
  restKindAfter,
  restOnRecheck,
  restSecFor,
  setProgressHighWater,
  sideRestFor,
  supersetFlowStep,
  transitionRestFor,
  warmupRestSecFor
} from '@forklift/core/supersetFlow'
import { isWarmupRow, type Side } from '@forklift/core/workout-model'
import { useUI } from '../../../store/useUI.ts'
import type { Active, FocusProgress, Live } from '../types.ts'
import type { Flow } from './flow.ts'
import { liveState, startRest, update } from './live.ts'

// The pause between the left and the right side of one timed per-side set (owner's call): long
// enough to turn over, far shorter than the rest the set earns once both sides are held.
export const SWITCH_SIDES_SEC = 10

// One side of a per-side reps set ticked, the other still to go: the set's own rest when it
// has one ("Rest after this set", #853), else the exercise's break between sides
// (sideRestFor); none otherwise, as before.
export function restBetweenSides(idx: number, i: number, side: Side) {
  const e = liveState().active?.entries[idx]
  const row = e?.sets?.[i]
  if (!e || !row?.sides?.[side]?.done || row.sides[side === 'L' ? 'R' : 'L']?.done) return
  const ownSec = ownSetRest(e.sets[setSpanAt(e.sets, i)[0]])
  const pause = sideRestFor(e.target, { timed: false, ownSec })
  if (pause != null && pause > 0) startRest(pause, idx, { kind: 'switch', forSet: i })
}

/** Where the workout stands after a tick. */
interface After {
  A: Active
  idx: number
  i: number
  /** The exercise or superset the set belongs to, whether it is done, and what is left after it. */
  unit: number[] | undefined
  unitDone: boolean
  nextUnit: number[] | null
  workoutDone: boolean
  /** The rest this set has earned, in seconds. */
  rest: number
}

function afterTick(S: Live, idx: number, i: number): After {
  const A = S.active
  const units = supersetUnits(A.entries)
  const unit = units.find(u => u.includes(idx))
  const unitDone = !!unit?.every((ui: number) => !hasOpenSets(A.entries[ui]))
  const nextUnit = unitDone ? nextUnfinishedUnit(A.entries, units, idx) : null
  const at = { A, idx, i, unit, unitDone, nextUnit, workoutDone: unitDone && !nextUnit }
  return { ...at, rest: restEarned(S, at) }
}

// The rest this set has earned: the exercise's own restSec when it set one, the default for
// a main lift or an accessory when it did not, and the longest of the group's across a superset (issue #10).
// Resolved once here so every branch below times the same break.
function restEarned(S: Live, { A, idx, i, unit = [idx], unitDone, nextUnit }: Omit<After, 'rest'>): number {
  const e = A.entries[idx]!
  // A set given its own rest in its menu (#609) keeps it, whatever the exercise would rest.
  const own = ownSetRest(e.sets[setSpanAt(e.sets, i)[0]])
  if (own != null) return own
  // The exercise is done and another follows: the rest into it may be a transition of its
  // own (D#487), the exercise's or the profile's.
  const into = unitDone && nextUnit ? transitionRestFor(A.entries, unit, S.nextRestSec) : null
  if (into !== null) return into
  // A pyramid set may carry its own rest, standing in for the exercise's (pyramidRestFor).
  const setRest = { idx, sec: pyramidRestFor(e.target, e.sets, i) }
  const restSec = restSecFor(A.entries, unit, id => defaultRest(S, id), setRest)
  // A warm-up ramp set may rest shorter than a work set (the exercise's warmupRestSec, else the
  // profile's); the last ramp set, into the first work set, still gets the working rest.
  return warmupRestSecFor(e, i, restSec, S.warmupRestSec)
}

// A re-check of finished work must not navigate or reopen a sheet, but it may still owe
// you a rest: see restOnRecheck, and the other half of issue #3. A rest that already ran
// out and only shows Ready is not running: it has nothing left to time. A paused one is
// still the rest you are in, held on purpose, and a re-check leaves it as it is.
function restAgain({ A, idx, i, unit, unitDone, workoutDone, rest }: After) {
  const timer = useUI.getState().timer
  if (!restOnRecheck({ timerRunning: !!(timer && !timer.ready), unitDone, lastUnit: workoutDone })) return
  const superset = (unit?.length || 0) > 1
  startRest(rest, idx, { forSet: i, rest: restKindAfter({ row: A.entries[idx]!.sets[i], unitDone, superset }) })
}

// Between the two sides of one timed per-side set (a side plank's left, then its right):
// a short "Switch sides" pause instead of the set's whole rest, which comes once both
// sides are held (owner's call). A rest switched Off stays off. True when the other side is next.
function switchSides({ A, idx, i, rest }: After): boolean {
  const { sets: rows, target } = A.entries[idx]!
  const sideOf = (r: SetRow | undefined) => (r && !isWarmupRow(r) ? r.side : null)
  const here = sideOf(rows[i])
  let partner: SetRow | undefined
  if (here === 'L' && sideOf(rows[i + 1]) === 'R') partner = rows[i + 1]
  else if (here === 'R' && sideOf(rows[i - 1]) === 'L') partner = rows[i - 1]
  if (!partner || partner.done) return false
  const pause = sideRestFor(target, { timed: true, restAfter: rest, switchSec: SWITCH_SIDES_SEC })
  if (pause != null && pause > 0) {
    startRest(pause, idx, { kind: 'switch', forSet: i })
    return true
  }
  // "No timer" between sides: straight on to the other side, the set's rest still to come.
  if (target?.sideRestOff !== true) return false
  useUI.getState().stopRest()
  return true
}

// The set's rest, and in a superset the step to its next exercise.
function restAndStep({ A, idx, i, unit, unitDone, nextUnit, workoutDone, rest }: After) {
  // Singleton units are ordinary exercises: they rest between sets and after the closing
  // one (also when the next exercise starts with warm-ups, #853), and never enter superset
  // navigation.
  if (!unit || unit.length <= 1) {
    if (restAfterSet({ unitDone, lastUnit: workoutDone }))
      startRest(rest, idx, { forSet: i, rest: restKindAfter({ row: A.entries[idx]!.sets[i], unitDone }) })
    return
  }
  const step = supersetFlowStep(A.entries, unit, idx)
  if (!step) return
  if (step.unitDone) {
    if (nextUnit?.length) startRest(rest, idx, { forSet: i, rest: 'exercise' })
    return
  }
  const next = step.nextIdx
  if (next != null)
    update((s: Live) => {
      if (s.active) s.active.cur = next
    })
  if (step.roundDone) startRest(rest, idx, { forSet: i, rest: 'superset' })
}

/** After a set is done: only progress beyond this exercise's high-water mark may navigate or change rest.
 *  This prevents an uncheck/re-check of finished work from replaying the flow side effects. */
export function moveOn(
  flow: Flow,
  { idx, i }: { idx: number; i: number },
  mode: string,
  onFocusProgress?: FocusProgress
) {
  const S = liveState()
  const entry = S.active?.entries[idx]
  if (!entry) return
  const progress = setProgressHighWater(entry, flow.current.marks[idx] || 0)
  flow.current.marks[idx] = progress.highWater
  const after = afterTick(S, idx, i)
  const { A, unit, unitDone, nextUnit } = after
  if (!progress.isNew) return restAgain(after)

  // The exercise you just finished folds away: the marker moves on to what is left, so the
  // open unit is the next thing to do. The scroll anchor holds what is on screen while it folds,
  // and flow.reveal brings the next exercise up if it was left low on the screen. Only on new
  // progress, never on a re-tick, and never in a past workout, where the marker stays put.
  if (!A.backfill && nextUnit && unit?.includes(A.cur)) {
    flow.current.reveal = true
    update((s: Live) => {
      if (s.active) s.active.cur = nextUnit[0]!
    })
  }
  if (mode === 'time' && switchSides(after)) return
  // stopRest() first so a rest that belongs after this set replaces the one that was running.
  if (unitDone) useUI.getState().stopRest()
  restAndStep(after)
  onFocusProgress?.({ unitDone })
}
