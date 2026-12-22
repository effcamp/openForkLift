// How long a workout still takes (issue #478): the one estimate in the app. The header's time left, the
// session builder, and anything that has to fit a workout into the minutes there are, ask here.
//
// It walks through the open sets the way the workout screen does and adds up what each one takes, from one
// tick to the next: the rest before it and the set itself.
//   your own pace   the median of recent sessions, per exercise (paceOf)
//   the plan        without that: the time the reps take, and the rest the exercise asks for
// A hold and cardio say how long they are, so they always go by the plan. Moving to the next exercise and
// setting it up is a step of its own. A few sets in, the estimate leans towards how today is going.
//
// Groups that run on the clock (circuits, AMRAP, EMOM, intervals) are the app's (lib/circuit.ts), so the
// caller hands their rule in (ClockRule).
import { isOpen } from './cut-sets.ts'
import { distanceKmOf } from './distance.ts'
import { BURST_MS, FORGOTTEN_GAP_MS } from './finish-workout.ts'
import { modeOf, supersetUnits, type Unit } from './history.ts'
import type { Entry, SetRow, State, Workout } from './model.ts'
import { defaultRest } from './rest-defaults.ts'
import { pickedSetRest, restInUnit, restIntoNext, SWITCH_SIDES_SEC } from './rest-in-unit.ts'
import { sideRestFor } from './supersetFlow.ts'
import { clustersOf, dropsOf, hasCompletedWork, isSideSet, isWarmupRow } from './workout-model.ts'
import { elapsedMs, isPaused, pausedBetween, pauseSpans } from './workout-pause.ts'

/** Moving to the next exercise and setting it up, without a history that says otherwise. */
export const SETUP_SEC = 90
/** The rest counted for an exercise whose timer is off: no timer is not no rest. */
const REST_SEC = 90
const REP_SEC = 4
const MIN_SET_SEC = 35
const MIN_WARMUP_SEC = 20
/** What is counted for the set you are on once its time is up: it still has to be done. */
const OVERDUE_SEC = 45

const RECENT_WORKOUTS = 100
const SESSIONS = 5
const MIN_SAMPLES = 2

// Today's pace: from this many sets on, never further from the usual than this.
const TODAY_MIN = 3
const TODAY_HALF = 4
const TODAY_LOW = 0.7
const TODAY_HIGH = 1.4

/** What is left of a group that runs on the clock, in seconds. */
export interface Clocked {
  left: number
  /** How much of `left` is the step you are in, or the first one: waiting uses up that, never what follows. */
  step: number
  /** Its clock is on, so `left` is already as of now. */
  running?: boolean
}
/** Reads that off a group: nothing left once it is over, null for a group that has no clock. */
export type ClockRule = (active: { entries: Entry[]; circuits?: unknown }, unit: readonly number[]) => Clocked | null

/** How fast someone trains: seconds from one tick to the next. */
export interface Pace {
  /** By the exercise of the tick before and of this one (the same one, outside a superset): stepKey. */
  steps: ReadonlyMap<string, number>
  /** Between two exercises, the first set of the next one left out; null when not known. */
  setup: number | null
}
const NO_PACE: Pace = { steps: new Map(), setup: null }

type Profile = Partial<State>
type Session = Pick<Workout, 'entries'>
/** One set of the session, and where it is: set `i` of entry `idx`. */
interface At {
  idx: number
  i: number
  e: Entry
  row: SetRow
}

const num = (v: unknown): number => (Number(v) > 0 ? Number(v) : 0)
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
function median(list: readonly number[]): number {
  const s = [...list].sort((a, b) => a - b)
  const upper = s[s.length >> 1] ?? 0
  return s.length % 2 ? upper : ((s[(s.length >> 1) - 1] ?? 0) + upper) / 2
}

/* ---------- one set ---------- */

const modeAt = (e: Entry): string => modeOf({ ...e.target, id: e.id })
/** Whether a set says itself how long it takes. */
const isCardio = (e: Entry): boolean => modeAt(e) === 'cardio'
const isTimed = (e: Entry): boolean => modeAt(e) === 'time' || isCardio(e)

function cardioSec(row: SetRow, target: Entry['target']): number {
  const speed = num(row.speed)
  // Logged by distance with no minutes yet: as long as that takes at its speed.
  const byDistance = !num(row.min) && speed ? (distanceKmOf(row) / speed) * 60 : 0
  return (num(row.min) || byDistance || num(target?.min) || 20) * 60
}

/** A per-side set with one side done and the other to go. */
const halfDone = (row: SetRow): boolean => isSideSet(row) && !row.sides.L.done !== !row.sides.R.done

function repsSec(row: SetRow, target: Entry['target']): number {
  const sides = isSideSet(row) ? [row.sides.L, row.sides.R] : [row]
  // A per-side set holds the reps of both sides, and each side is a set of its own to do.
  const reps = num(row.r) || num(target?.reps) || 10
  const min = (isWarmupRow(row) ? MIN_WARMUP_SEC : MIN_SET_SEC) * sides.length
  let sec = Math.max(min, reps * REP_SEC)
  for (const s of sides) {
    // Drops are reps on top of the set's; the bursts of a rest-pause set are its own, with short rests between.
    for (const d of dropsOf(s)) sec += (num(d.r) || 8) * REP_SEC
    for (const c of clustersOf(s)) sec += num(c.restSec) || 15
  }
  if (sides.length > 1) sec += sideRestFor(target, { timed: false }) ?? 0
  return halfDone(row) ? sec / 2 : sec
}

/** How long doing one set takes by the plan, its rest left out, in seconds. */
export function setSec(entry: Entry, row: SetRow): number {
  const { target } = entry
  switch (modeAt(entry)) {
    case 'cardio':
      return cardioSec(row, target)
    case 'time':
      if (isSideSet(row)) return num(row.sides.L.sec) + num(row.sides.R.sec) || 2 * (num(target?.sec) || 45)
      return num(row.sec) || num(target?.sec) || 45
    case 'distance':
      return Math.max(MIN_SET_SEC, num(row.m) || num(target?.m) || 20)
    default:
      return repsSec(row, target)
  }
}

/* ---------- the ticks of a session ---------- */

interface Tick extends At {
  at: number
}
/** The time from one tick to the next one. */
interface Interval {
  from: Tick
  to: Tick
  sec: number
  /** Both in one exercise or superset. */
  same: boolean
}

function ticksOf(w: Session): Tick[] {
  const out: Tick[] = []
  w.entries.forEach((e, idx) => {
    if (!Array.isArray(e?.sets)) return
    e.sets.forEach((row, i) => {
      if (hasCompletedWork(row) && typeof row.at === 'number' && Number.isFinite(row.at))
        out.push({ idx, i, e, row, at: row.at })
    })
  })
  return out.sort((a, b) => a.at - b.at)
}

const stepKey = (from: At, to: At): string => `${from.e.id}>${to.e.id}${isWarmupRow(to.row) ? ' w' : ''}`

/**
 * The ticks a pace can be read from. Left out: a break, sets ticked in one burst, and what goes by a clock.
 * The exercises of a superset may be ticked together at the end of a round, which is no burst.
 */
function intervalsOf(w: Session, between: (a: number, b: number) => number = (a, b) => b - a): Interval[] {
  const units = supersetUnits(w.entries)
  const clocked = (tick: Tick): boolean => !!tick.e.target?.sgCircuit
  const last = new Map<number, number>()
  const out: Interval[] = []
  let from: Tick | null = null
  for (const to of ticksOf(w)) {
    const before: Tick | null = from
    const own = last.get(to.idx)
    from = to
    last.set(to.idx, to.at)
    if (!before || clocked(before) || clocked(to) || isTimed(to.e) || halfDone(to.row)) continue
    const ms = between(before.at, to.at)
    const same = units.some(u => u.includes(before.idx) && u.includes(to.idx))
    const round = same && before.idx !== to.idx && own !== undefined && to.at - own >= BURST_MS
    if (ms > FORGOTTEN_GAP_MS || (ms < BURST_MS && !round)) continue
    out.push({ from: before, to, sec: ms / 1000, same })
  }
  return out
}

const paces = new WeakMap<object, Pace>()

/** Your own pace, from the last sessions each exercise was in. Kept per list, so asking again costs nothing. */
export function paceOf(workouts: readonly Workout[] | null | undefined): Pace {
  if (!Array.isArray(workouts) || !workouts.length) return NO_PACE
  const kept = paces.get(workouts)
  if (kept) return kept
  const seen = new Map<string, { sessions: number; list: number[] }>()
  const add = (found: Map<string, number[]>): void => {
    for (const [key, list] of found) {
      const s = seen.get(key) ?? { sessions: 0, list: [] }
      if (s.sessions >= SESSIONS) continue
      s.sessions++
      s.list.push(...list)
      seen.set(key, s)
    }
  }
  const recent = (workouts as readonly Workout[])
    .filter(w => Array.isArray(w?.entries))
    .sort((a, b) => num(b.start) - num(a.start))
    .slice(0, RECENT_WORKOUTS)
  for (const w of recent) {
    const found = new Map<string, number[]>()
    for (const { from, to, sec, same } of intervalsOf(w)) {
      const key = same ? stepKey(from, to) : 'setup'
      const value = same ? sec : sec - setSec(to.e, to.row)
      if (value > 0) found.set(key, [...(found.get(key) ?? []), value])
    }
    add(found)
  }
  const steps = new Map<string, number>()
  for (const [key, { list }] of seen) if (list.length >= MIN_SAMPLES) steps.set(key, median(list))
  const setup = steps.get('setup') ?? null
  steps.delete('setup')
  const pace = { steps, setup }
  paces.set(workouts, pace)
  return pace
}

/* ---------- the sets to come ---------- */

/** From one tick to the next: how long that takes, and whether it follows your pace or a stated length. */
interface Step {
  sec: number
  /** The set itself, without what comes before it. */
  work: number
  timed: boolean
}
interface Ctx {
  S: Profile
  A: Session
  pace: Pace
}

function restBetween({ S, A }: Ctx, unit: Unit, from: At, to: At): number {
  const rest = restInUnit(S, A.entries, unit, from.idx, from.i)
  // No timer: meant between warm-ups, after cardio and for a set that was told so, else it is only a rest nobody times.
  if (rest > 0 || pickedSetRest(from.e, from.i) !== null || isWarmupRow(to.row) || isCardio(from.e)) return rest
  return defaultRest(S, from.e.id, from.e.target) || REST_SEC
}

/** A set after another one of its exercise or superset. `wraps`: a superset's round is over, so it rests. */
function stepWithin(ctx: Ctx, unit: Unit, from: At, to: At, wraps: boolean): Step {
  const work = setSec(to.e, to.row)
  const timed = isTimed(to.e)
  if (halfDone(to.row)) return { sec: work, work, timed }
  if (otherSide(from, to)) {
    const restAfter = restBetween(ctx, unit, from, to)
    const pause = sideRestFor(to.e.target, { timed: true, restAfter, switchSec: SWITCH_SIDES_SEC }) ?? 0
    return { sec: pause + work, work, timed }
  }
  const usual = timed || pickedSetRest(from.e, from.i) !== null ? undefined : ctx.pace.steps.get(stepKey(from, to))
  return { sec: usual ?? (wraps ? restBetween(ctx, unit, from, to) : 0) + work, work, timed }
}

// A per-side hold is an L row and an R row, done one after the other.
const otherSide = (from: At, to: At): boolean =>
  from.idx === to.idx && to.i === from.i + 1 && from.row.side === 'L' && to.row.side === 'R'

// Whether `to` finishes the set `from` began, so a superset doesn't move on in between.
const sameSet = (from: At, to: At): boolean => otherSide(from, to) || (from.idx === to.idx && from.i === to.i)

/** The first set of an exercise: getting there, setting it up, and the set. */
function stepInto({ S, A, pace }: Ctx, before: Unit | null, to: At): Step {
  const work = setSec(to.e, to.row)
  const rest = before ? (restIntoNext(S, A.entries, before) ?? 0) : 0
  return { sec: (pace.setup ?? Math.max(SETUP_SEC, rest)) + work, work, timed: isTimed(to.e) }
}

const openSets = (e: Entry | undefined, idx: number): At[] =>
  e ? e.sets.flatMap((row, i) => (isOpen(e, i) ? [{ idx, i, e, row }] : [])) : []

/** The open sets of a unit in the order they come, after `last` when the unit is the one you are in. */
function stepsOf(ctx: Ctx, unit: Unit, last: At | null, before: Unit | null): Step[] {
  const open = unit.map(idx => openSets(ctx.A.entries[idx], idx))
  const out: Step[] = []
  let from = last
  let pos = last ? unit.indexOf(last.idx) : -1
  for (;;) {
    const mine = open[pos]?.[0]
    const stays = !!from && !!mine && sameSet(from, mine)
    const later = open.findIndex((rows, k) => k > pos && rows.length > 0)
    const next = later >= 0 ? later : open.findIndex(rows => rows.length > 0)
    const at = stays ? pos : next
    const to = open[at]?.shift()
    if (!to) return out
    out.push(from ? stepWithin(ctx, unit, from, to, at <= pos) : stepInto(ctx, before, to))
    from = to
    pos = at
  }
}

/* ---------- today's pace ---------- */

/** A superset's round as it was done, from a tick to the next one of the same exercise. */
interface Round {
  start: Tick
  last: Tick
  sec: number
  usual: number
}

// How today compares with what the estimate would have said of the sets done so far: 1 is as usual.
function todayFactor(ctx: Ctx, units: readonly Unit[], between: (a: number, b: number) => number): number {
  // As they stood before they were done: what a set rests depends on the ones still open after it.
  const entries = ctx.A.entries.map(e => ({ ...e, sets: (e.sets ?? []).map(s => ({ ...s, done: false })) }))
  const then: Ctx = { ...ctx, A: { entries } }
  const ratios: number[] = []
  // A superset is compared a round at a time: its exercises may be ticked together at the end of one, and
  // then the seconds in between say nothing.
  let round = null as Round | null
  for (const { from, to, sec, same } of intervalsOf(ctx.A, between)) {
    const unit = units.find(u => u.includes(from.idx))
    if (!unit) continue
    const wraps = unit.indexOf(to.idx) <= unit.indexOf(from.idx)
    const usual = (same ? stepWithin(then, unit, from, to, wraps) : stepInto(then, unit, to)).sec
    if (!same || from.idx === to.idx) {
      ratios.push(sec / usual)
      round = null
      continue
    }
    // A tick left out in between starts a new round.
    const open = round
    round =
      open?.last === from
        ? { start: open.start, last: to, sec: open.sec + sec, usual: open.usual + usual }
        : { start: from, last: to, sec, usual }
    if (to.idx !== round.start.idx) continue
    ratios.push(round.sec / round.usual)
    round = null
  }
  if (ratios.length < TODAY_MIN) return 1
  const lean = ratios.length / (ratios.length + TODAY_HALF)
  return clamp(1 + (median(ratios) - 1) * lean, TODAY_LOW, TODAY_HIGH)
}

/* ---------- the answer ---------- */

/**
 * The milliseconds a workout still takes at `now`, or null when nothing is left to do. `active` may be a
 * session that hasn't started: rows and targets are all it needs, and the answer is the whole workout.
 * Skipped exercises and cut sets take no time.
 *
 * It counts down through the set and rest you are in. Past their time it stands at what the open sets
 * still need, so it is the finish time that moves. A paused workout stands still.
 */
export function timeLeft(
  S: Profile,
  active: Partial<Workout> & Pick<Workout, 'entries'>,
  { clock, now = Date.now(), pace = paceOf(S.workouts) }: { clock: ClockRule; now?: number; pace?: Pace }
): number | null {
  const ctx: Ctx = { S, A: active, pace }
  const units = supersetUnits(active.entries)
  const last = ticksOf(active).at(-1) ?? null
  const here = last ? units.findIndex(u => u.includes(last.idx)) : -1
  const spans = pauseSpans(active, now)
  const between = (a: number, b: number): number => b - a - pausedBetween(spans, a, b)

  const steps: Step[] = []
  const clocks = new Map(units.map(u => [u, clock(active, u)]))
  // The unit you are in first, its clock on or your last tick in it, then the others as they stand.
  const running = units.find(u => clocks.get(u)?.running)
  const current = running ?? units[here] ?? null
  let before = units[here] ?? null
  for (const unit of current ? [current, ...units.filter(u => u !== current)] : units) {
    const from = unit === units[here] ? last : null
    const clocked = clocks.get(unit)
    const own: Step[] = []
    if (!clocked) own.push(...stepsOf(ctx, unit, from, before))
    else if (clocked.left > 0) {
      const setup = from || clocked.running ? 0 : (pace.setup ?? SETUP_SEC)
      own.push({ sec: setup + clocked.step, work: clocked.step, timed: true })
      own.push({ sec: clocked.left - clocked.step, work: 0, timed: true })
    }
    if (own.length) before = unit
    steps.push(...own)
  }
  const first = steps[0]
  if (!first) return null

  const factor = todayFactor(ctx, units, between)
  const secOf = (s: Step): number => (s.timed ? s.sec : s.sec * factor)
  // Since the last tick. A pause moves `start` on, so from there it is the workout's own clock.
  const passed = running ? 0 : (last ? between(last.at, now) : elapsedMs(active, now)) / 1000
  const underway = Math.max(secOf(first) - Math.max(0, passed), Math.min(first.work, OVERDUE_SEC))
  return (underway + steps.slice(1).reduce((n, s) => n + secOf(s), 0)) * 1000
}

/** The minutes a session that hasn't started takes, 0 for an empty one. */
export const sessionMinutes = (S: Profile, entries: readonly Entry[], clock: ClockRule, pace?: Pace): number =>
  Math.round((timeLeft(S, { entries: [...entries] }, { clock, now: 0, ...(pace ? { pace } : {}) }) ?? 0) / 60000)

/* ---------- what is shown ---------- */

/** How far off the shown finish may be before it moves, so it doesn't flicker with every tick. */
export const STEADY_MS = 2 * 60 * 1000

/** What the header shows of a workout with sets left. */
export interface Timeline {
  /** Whole minutes left, at least 1. */
  min: number
  /** When it is over; null while it is paused. */
  end: number | null
  /** How much of the workout is behind you, 0 to 1. */
  done: number
  /** The whole length it goes by, to hand back in as `shown`. */
  total: number
}

/**
 * The estimate as the header shows it, or null with nothing left. `shown` is the length it went by until
 * now, which stays unless it is off by STEADY_MS; leave it out when the sets of the workout changed.
 */
export function timelineOf(
  active: Workout,
  left: number | null,
  { now = Date.now(), shown = null }: { now?: number; shown?: number | null } = {}
): Timeline | null {
  if (left === null) return null
  const elapsed = elapsedMs(active, now)
  const total = shown !== null && Math.abs(elapsed + left - shown) < STEADY_MS ? shown : elapsed + left
  const at = isPaused(active) ? num(active.pausedAt) : now
  const end = Math.max(at, at + total - elapsed)
  // The minutes between the two clock times, so the time now, the minutes left and the finish add up.
  const min = Math.max(1, Math.floor(end / 60000) - Math.floor(at / 60000))
  return { min, end: isPaused(active) ? null : end, done: total > 0 ? clamp(elapsed / total, 0, 1) : 0, total }
}
