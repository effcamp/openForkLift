// Timed holds that run themselves (Settings → Workout → "Timed holds start by themselves").
//
// Without it a hold waits for its play button after every rest. With it the chain goes on its
// own: the rest ends (or a hold's set is ticked with no rest after it, or a superset goes straight on
// to a hold), the next timed set counts
// in (3, 2, 1, with the Timer alerts' sound and buzz), the hold starts, at 0 its set is ticked
// with the planned time, the set's rest starts, and round again. The two sides of a per-side hold
// keep their short switch pause, and a superset keeps its own turn order: the chain only ever
// starts the set the workout screen would lead to next (lib/workout-keys.ts nextOpenSet).
//
// The count-in is a setting of its own (countInSecFor, Settings → Workout → "Countdown before a
// timed set"): a tap on play counts in too, with holds that start by themselves on or off, and its
// length never makes a hold start by itself.
//
// Only the decisions live here; the timers are store/useUI.ts's (rest, count-in, hold) and the
// ticking is the workout screen's own tick. Every phase is a start and an end in wall-clock time,
// never a count of intervals, so a phone that was locked or asleep catches up from the clock: a
// hold that ran out meanwhile is logged with its planned seconds, at the time it ended, and its
// rest is as far along as it would have been.
import { nextOpenSet } from './workout-keys.ts'
import { isOpen } from '@forklift/core/cut-sets'
import { isWarmupRow } from '@forklift/core/workout-model'
import { ownSetRest, restSecFor, sideRestFor, warmupRestSecFor } from '@forklift/core/supersetFlow'
import { defaultRest } from '@forklift/core/rest-defaults'
import { pyramidRestFor } from '@forklift/core/pyramid'
import { supersetUnits } from '@forklift/core/history'
import type { Entry, ExCfg, SetRow, State } from '@forklift/core/model'

type Profile = Partial<State> | null | undefined
/** Whether the entry at an index is a timed one (the workout screen knows). */
type IsTimed = (idx: number) => boolean
/** A hold the chain starts next (nextAutoHold). */
export interface AutoHold {
  idx: number
  i: number
  id: string
  plan: number
  /** Its count-in, in seconds (countInSecFor). */
  countIn: number
  current: boolean
}
/** A running or paused phase: when it ends, or what it holds while paused. */
export interface Phase {
  endsAt: number
  left?: number | null
  paused?: boolean
  total?: number
}
/** A hold the forecast expects after the current one (forecastHolds). */
export interface ForecastHold {
  i: number
  restBefore: number
  plan: number
  kind: 'switch' | null
}
export interface Cue {
  dt: number
  title: string
}

/** The count-in before a hold, in seconds, where nobody picked another: 3, 2, 1, go. */
export const COUNT_IN_SEC = 3
/** The lengths Settings and an exercise offer; 0 is none. */
export const COUNT_IN_CHOICES: readonly number[] = [0, 3, 5, 10, 15]
const COUNT_IN_MAX = 60

/** A hold with no seconds of its own holds this long. */
export const DEFAULT_HOLD_SEC = 45

/**
 * Whether holds start by themselves for an exercise in the running workout. The exercise's own
 * choice (`target.autoHold`, true or false, from its settings) wins over the profile's; "Stop
 * auto" (`active.autoHoldsOff`) ends it for the rest of this workout, whatever either says. A
 * saved workout being edited, or one entered after the fact, runs nothing.
 */
export function autoHoldsFor(S: Profile, target: ExCfg | null | undefined): boolean {
  const A = S && S.active
  if (!A || A.autoHoldsOff === true || A.editingWorkoutId || A.backfill) return false
  if (target && target.autoHold === true) return true
  if (target && target.autoHold === false) return false
  return S?.autoHolds === true
}

const pickedCountIn = (v: unknown): number | null =>
  typeof v === 'number' && v >= 0 ? Math.min(COUNT_IN_MAX, Math.round(v)) : null

/** The seconds that count in before a hold of this exercise, 0 for none: its own (`target.countInSec`),
 *  else the profile's, else three. */
export function countInSecFor(S: Profile, target: ExCfg | null | undefined): number {
  return pickedCountIn(target?.countInSec) ?? pickedCountIn(S?.countInSec) ?? COUNT_IN_SEC
}

/** How long a hold of this row lasts: a plan put aside by a hold that did not finish, else its seconds. */
export function holdPlanSec(row: SetRow | null | undefined): number {
  if (!row) return DEFAULT_HOLD_SEC
  const plan = (!row.done && Number(row.planSec)) || Number(row.sec) || DEFAULT_HOLD_SEC
  return Math.max(1, Math.round(plan))
}

/**
 * The hold the chain starts next: `{ idx, i, id, plan, countIn, current }` (entry, set, exercise id,
 * its seconds, those of its count-in, and whether it is in the exercise marked current), or null when the next thing to do
 * is not a timed set that starts by itself. A reps set, a per-side reps row or an exercise with
 * auto off ends the chain there: the workout goes on as it always did.
 */
export function nextAutoHold(S: Profile, isTimed: IsTimed): AutoHold | null {
  const A = S && S.active
  if (!A || !Array.isArray(A.entries) || !A.entries.length) return null
  const next = nextOpenSet(A.entries, A.cur)
  if (!next || next.side) return null
  const e = A.entries[next.idx]
  if (!e || !isTimed(next.idx) || !autoHoldsFor(S, e.target)) return null
  return {
    idx: next.idx,
    i: next.i,
    id: e.id,
    plan: holdPlanSec(e.sets[next.i]),
    countIn: countInSecFor(S, e.target),
    current: !!next.current
  }
}

/**
 * Seconds left of a phase (`{ endsAt, left, paused }`) at `now`: what a paused one holds, else
 * what its end says. Rounded up, so a count-in reads 3, 2, 1 and only then 0 (go).
 */
export function phaseLeft(ph: Phase | null | undefined, now: number = Date.now()): number {
  if (!ph) return 0
  if (ph.paused) return Math.max(0, Math.round(ph.left || 0))
  return Math.max(0, Math.ceil((ph.endsAt - now) / 1000))
}

/**
 * A paused phase carries on: its end moves out by however long it was held. Returns the new end.
 * Pause does not count, so the hold logs what was actually held and the rest is as long as planned.
 */
export function resumedEnd(ph: Pick<Phase, 'left'> | null | undefined, now: number = Date.now()): number {
  return now + Math.max(0, Math.round((ph && ph.left) || 0)) * 1000
}

/**
 * What a hold logs: the planned seconds when it ran out (`early` false), else the seconds actually
 * held up to `now`, paused time left out (the end moved out by it). Never under one second for a
 * hold you ended yourself, never over the plan unless it ran into overtime.
 */
export function heldSec(
  wk: Phase | null | undefined,
  now: number = Date.now(),
  { early = true, overtimeMax = 0 }: { early?: boolean; overtimeMax?: number } = {}
): number {
  if (!wk) return 0
  const total = Math.max(1, Math.round(wk.total || 0))
  if (!early) return total
  const left = wk.paused ? Math.round(wk.left || 0) : Math.round((wk.endsAt - now) / 1000)
  return Math.max(1, Math.min(total + Math.max(0, overtimeMax), total - left))
}

/**
 * Whether a count-in should wait: a sheet is open on top (the effort picker, a note, the exercise's
 * settings) or a field has the keyboard. A hold never starts under a sheet someone is typing in;
 * the count-in is held where it is and goes on once the sheet is closed.
 */
export function shouldWait({
  sheets = 0,
  activeTag = '',
  editable = false
}: {
  sheets?: number
  activeTag?: string
  editable?: boolean
} = {}): boolean {
  if (sheets > 0) return true
  return editable || activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT'
}

/* ---------- the cues the phone books for a locked screen ---------- */

const restAfterRow = (S: Partial<State>, entries: Entry[], idx: number, i: number): number => {
  const e = entries[idx]!
  const rows = e.sets
  const rest = restSecFor(entries, [idx], (id, cfg) => defaultRest(S, id, cfg), {
    idx,
    sec: pyramidRestFor(e.target, rows, i)
  })
  const own = ownSetRest(rows[i])
  return own ?? warmupRestSecFor(e, i, rest, S.warmupRestSec)
}

/**
 * The holds of the same exercise after `from` (`{ idx, i }`, the hold now counting in or running),
 * as the chain will run them if nobody touches anything: `[{ i, restBefore, plan, kind }]`, where
 * restBefore is the rest (or the switch pause, `kind: 'switch'`) between the previous hold's end
 * and this one's count-in. The phone books an alert for each, so a locked phone still says when to
 * get ready and when to stop. Kept to one plain exercise: a superset, another exercise or a set
 * that is not a timed one ends the forecast (the page books again as soon as it runs).
 */
export function forecastHolds(
  S: Profile,
  from: { idx: number; i: number } | null | undefined,
  { isTimed, switchSec = 10, max = 4 }: { isTimed: IsTimed; switchSec?: number; max?: number }
): ForecastHold[] {
  const A = S && S.active
  if (!A || !from || !Array.isArray(A.entries)) return []
  const entries = A.entries
  const e = entries[from.idx]
  if (!e || !isTimed(from.idx) || !autoHoldsFor(S, e.target)) return []
  const units = supersetUnits(entries)
  const unit = units.find(u => u.includes(from.idx))
  if (!unit || unit.length > 1) return []
  const out: ForecastHold[] = []
  let i = from.i
  for (let k = 0; k < max; k++) {
    const hold = holdAfter(S, entries, e, from.idx, i, switchSec)
    if (!hold) break
    out.push(hold)
    i = hold.i
  }
  return out
}

const sideOf = (r: SetRow | undefined) => (r && !isWarmupRow(r) ? r.side : null)

// The hold that follows row `i` of entry `idx`, with the rest before it: a side switch between
// the two sides of a per-side hold, else the rest after the row. Null at the end or at a set
// logged with both sides on one row.
function holdAfter(
  S: NonNullable<Profile>,
  entries: Entry[],
  e: Entry,
  idx: number,
  i: number,
  switchSec: number
): ForecastHold | null {
  const rows = e.sets
  const j = rows.findIndex((r, n) => n > i && r && isOpen(e, n))
  if (j < 0) return null
  const row = rows[i],
    next = rows[j]!
  if (next.sides) return null
  const pair = sideOf(row) === 'L' && sideOf(next) === 'R' && j === i + 1
  const restAfter = restAfterRow(S, entries, idx, i)
  let restBefore = restAfter,
    kind: ForecastHold['kind'] = null
  if (pair) {
    const pause = sideRestFor(e.target, { timed: true, restAfter, switchSec, ownSec: ownSetRest(row) })
    restBefore = pause != null && pause > 0 ? pause : 0
    kind = 'switch'
  }
  return { i: j, restBefore: Math.max(0, Math.round(restBefore || 0)), plan: holdPlanSec(next), kind }
}

/**
 * The alerts a locked phone rings for the chain, from the end of the phase now running
 * (`first`, ms since 1970) on: `{ at, cues: [{ dt, title }] }`, each cue `dt` ms after `at`.
 * `start` is what the first end is: 'rest' (the count-in begins, then the hold), 'countin' (the
 * hold begins) or 'hold' (it ends, then the forecast holds follow). `countIn`: the count-in's
 * seconds; with 0 there is no "get ready". `words` are the titles: { ready(name), go(name), done(name) }.
 */
export function chainCues({
  start,
  at,
  name,
  plan,
  countIn = COUNT_IN_SEC,
  forecast = [],
  words,
  maxCues = 12
}: {
  start: 'rest' | 'countin' | 'hold' | string
  at: number
  name: string
  plan: number
  countIn?: number
  forecast?: readonly ForecastHold[]
  words: { ready: (name: string) => string; go: (name: string) => string; done: (name: string) => string }
  maxCues?: number
}): { at: number; title: string; cues: Cue[] } {
  const cues: Cue[] = []
  let dt = 0
  const push = (ms: number, title: string) => {
    dt += ms
    cues.push({ dt, title })
  }
  let title: string
  if (start === 'rest' && countIn > 0) {
    title = words.ready(name)
    push(countIn * 1000, words.go(name))
    push(plan * 1000, words.done(name))
  } else if (start !== 'hold') {
    title = words.go(name)
    push(plan * 1000, words.done(name))
  } else {
    title = words.done(name)
  }
  for (const f of forecast) {
    if (cues.length + 3 > maxCues) break
    if (countIn > 0) push(f.restBefore * 1000, words.ready(name))
    push((countIn || f.restBefore) * 1000, words.go(name))
    push(f.plan * 1000, words.done(name))
  }
  return { at, title, cues }
}
