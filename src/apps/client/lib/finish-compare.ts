// The finish summary's "last time / next time" (#324): one line per lift, today against the
// previous session of the same exercise, and what the next session will open at. "Next" has no
// rule of its own: it is buildPlannedEntry, the same call Start makes, run on the state right
// after this workout was saved, so the summary cannot promise a number the next session won't.
import { isShort, saysNothing } from '@forklift/core/cut-sets'
import { isWarmupRow, isFailureSet } from '@forklift/core/workout-model'
import { buildPlannedEntry } from '@forklift/core/session-start'
import { workoutAt, modeOf } from '@forklift/core/history'
import { setBandsOf } from '@forklift/core/bands'
import { routineSlotIndex } from '@forklift/core/routines'
import type { Entry, ExCfg, Routine, RoutineSlot, SetRow, State, Workout } from '@forklift/core/model'

type MaybeEntry = Pick<Entry, 'sets'> | null | undefined
/** One lifted set as the summary shows it. */
export type WorkSet = {
  w: number
  r: number
  f?: true
  bands?: string[]
}
/** One timed hold as the summary shows it. */
export type HoldSet = {
  sec: number
  w: number
  side?: 'L' | 'R'
  f?: true
}
/** One carry or sled as the summary shows it: its metres. */
export type CarrySet = {
  m: number
  w: number
  f?: true
}
export type Trend = -1 | 0 | 1
/** What the next session opens at, and how that compares with today. */
export interface NextLift {
  w: number | null
  r: number | null
  sets: number | null
  kind: string
  bands?: string[]
}
export interface NextHold {
  sec: number
  w: number | null
  kind: string
  side?: true
}
/** One lift's row of the summary (finishCompare). */
export interface CompareRow {
  id: string
  today: WorkSet[]
  last: WorkSet[] | null
  trend: Trend | null
  next: NextLift | null
  holds?: HoldSet[]
  lastHolds?: HoldSet[] | null
  nextHold?: NextHold | null
  carries?: CarrySet[]
  lastCarries?: CarrySet[] | null
  /** Made easier for the day: no arrow, and next time is no step from today. */
  easy?: true
}

const workSets = (entry: MaybeEntry): WorkSet[] =>
  (Array.isArray(entry?.sets) ? entry.sets : [])
    .filter(s => s && s.done && !isWarmupRow(s) && Number(s.r) > 0)
    // `f`: taken to failure, so the summary can mark it; written only when true.
    // `bands`: the colours of a band set, so "Today" says "12 × Red" as History does (QA 1.4.5).
    .map(s => ({
      w: Number(s.w) || 0,
      r: Math.round(Number(s.r)),
      ...(isFailureSet(s) ? { f: true } : {}),
      ...(setBandsOf(s).length ? { bands: setBandsOf(s) } : {})
    }))

// The timed holds of an entry (a plank, a dead hang): done, not a warm-up, a time and no reps.
// `side`: a per-side hold is one row per side (buildWorkSets), so the summary can say which.
const holdSets = (entry: MaybeEntry): HoldSet[] =>
  (Array.isArray(entry?.sets) ? entry.sets : [])
    .filter(s => s && s.done && !isWarmupRow(s) && Number(s.sec) > 0 && !(Number(s.r) > 0))
    .map(s => ({
      sec: Math.round(Number(s.sec)),
      w: Number(s.w) || 0,
      ...(s.side === 'L' || s.side === 'R' ? { side: s.side } : {}),
      ...(isFailureSet(s) ? { f: true } : {})
    }))

// The carries and sleds of an entry: done, not a warm-up, a distance.
const carrySets = (entry: MaybeEntry): CarrySet[] =>
  (Array.isArray(entry?.sets) ? entry.sets : [])
    .filter(s => s && s.done && !isWarmupRow(s) && Number(s.m) > 0)
    .map(s => ({ m: Number(s.m), w: Number(s.w) || 0, ...(isFailureSet(s) ? { f: true } : {}) }))

const secs = (sets: HoldSet[]) => sets.reduce((n, s) => n + s.sec, 0)
/** -1, 0 or 1 for holds: by the heaviest added weight first, then by the time held in total. */
export function holdTrendOf(today: HoldSet[], last: HoldSet[] | null | undefined): Trend | null {
  if (!last?.length) return null
  const dw = top(today) - top(last)
  if (Math.abs(dw) > 1e-9) return dw > 0 ? 1 : -1
  const ds = secs(today) - secs(last)
  return ds ? (Math.sign(ds) as Trend) : 0
}

const top = (sets: readonly { w: number }[]) => sets.reduce((m, s) => Math.max(m, s.w), 0)
const reps = (sets: WorkSet[]) => sets.reduce((n, s) => n + s.r, 0)

/** -1, 0 or 1: today against last time, by the heaviest set first, then by total reps. */
export function trendOf(today: WorkSet[], last: WorkSet[] | null | undefined): Trend | null {
  if (!last?.length) return null
  const dw = top(today) - top(last)
  if (Math.abs(dw) > 1e-9) return dw > 0 ? 1 : -1
  const dr = reps(today) - reps(last)
  return dr ? (Math.sign(dr) as Trend) : 0
}

/** -1, 0 or 1 for carries: by the heaviest load first, then by the metres in total. */
function carryTrendOf(today: CarrySet[], last: CarrySet[] | null): Trend | null {
  if (!last?.length) return null
  const metres = (sets: CarrySet[]) => sets.reduce((n, s) => n + s.m, 0)
  const d = top(today) - top(last) || metres(today) - metres(last)
  return Math.sign(d) as Trend
}

/**
 * Rows for the summary of `w`, read from `st` (which already holds `w`). Cardio is left out (it
 * has its own block, finishCardio).
 * A timed hold is a row like a lift: `holds` today, `lastHolds`, and `nextHold` { sec, w, kind,
 * side } where the routine's progression has one. An exercise that was done both ways in one
 * session (reps, then switched to time) carries both `today` and `holds` in its one row.
 * A carry or a sled has `carries` and `lastCarries`, and nothing next: no rule progresses a distance.
 * `places`: which exercise of its routine each of `w.entries` was, as the running session knew (routines.ts).
 */
export function finishCompare(st: State, w: Workout, places: readonly Entry['place'][] = []): CompareRow[] {
  const workouts = (st?.workouts || []).filter(x => x && x !== w && x.id !== w?.id && workoutAt(x) < workoutAt(w))
  const rows: CompareRow[] = []
  const seen = new Set<string>()
  const planned = (w?.entries || []).map((entry, i) => ({ ...entry, place: places[i] }))
  for (const [i, entry] of (w?.entries || []).entries()) {
    if (!entry?.id || seen.has(entry.id)) continue
    // An entry from before targets were stamped carries its mode and cardio fields itself.
    const mode = modeOf(entry.target || (entry as unknown as ExCfg))
    if (mode === 'distance') {
      const row = carryRow(workouts, entry, isShort(w))
      if (row) {
        seen.add(entry.id)
        rows.push(easyRow(entry, row))
      }
      continue
    }
    if (mode !== 'reps' && mode !== 'time') continue
    const today = workSets(entry)
    const holds = holdSets(entry)
    if (!today.length && !holds.length) continue
    seen.add(entry.id)
    const { last, lastHolds } = lastTime(workouts, entry.id, today, holds)
    // One that was swapped in or added has no slot of its own, and shows that of the same exercise in the routine.
    const slotIn = (r: Routine) => r.ex?.[routineSlotIndex(r, planned, i)] ?? r.ex?.find(c => c?.id === entry.id)
    const { next, nextHold } = nextTime(st, w, { entry, today, holds }, slotIn)
    const trend = trendFor(isShort(w), { today, last, holds, lastHolds })
    rows.push(
      easyRow(entry, {
        id: entry.id,
        today,
        last,
        trend,
        next,
        ...(holds.length ? { holds, lastHolds, nextHold } : {})
      })
    )
  }
  return rows
}

// Easier on purpose is no loss, and the plan's next weight no step up from it.
const easyRow = (entry: Entry, row: CompareRow): CompareRow =>
  entry.easy === true ? { ...row, trend: null, easy: true } : row

function carryRow(workouts: Workout[], entry: Entry, short: boolean): CompareRow | null {
  const carries = carrySets(entry)
  if (!carries.length) return null
  let lastCarries: CarrySet[] | null = null
  for (const x of [...workouts].reverse()) {
    const prev = (x.entries || []).find(e => e?.id === entry.id)
    const sets = prev && !saysNothing(x, prev) ? carrySets(prev) : []
    if (!sets.length) continue
    lastCarries = sets
    break
  }
  const judged = (sets: CarrySet[]) => (short ? best(sets, s => s.m) : sets)
  const trend = carryTrendOf(judged(carries), lastCarries && judged(lastCarries))
  return { id: entry.id, today: [], last: null, trend, next: null, carries, lastCarries }
}

type Sides = { today: WorkSet[]; last: WorkSet[] | null; holds: HoldSet[]; lastHolds: HoldSet[] | null }
// Lifted and held in one session: the lift decides the arrow where it has a last time. Fewer sets on purpose
// (core/short-session.ts): then the best set is held against the best one of last time.
function trendFor(short: boolean, { today, last, holds, lastHolds }: Sides): Trend | null {
  const lifts = (sets: WorkSet[]): WorkSet[] => (short ? best(sets, s => s.r) : sets)
  const held = (sets: HoldSet[]): HoldSet[] => (short ? best(sets, s => s.sec) : sets)
  return today.length && (last || !holds.length)
    ? trendOf(lifts(today), last && lifts(last))
    : holdTrendOf(held(holds), lastHolds && held(lastHolds))
}

// The heaviest set, and the longest of those.
const best = <T extends { w: number }>(sets: readonly T[], much: (s: T) => number): T[] =>
  [...sets].sort((a, b) => b.w - a.w || much(b) - much(a)).slice(0, 1)

/** The sets and the holds of the last earlier session that had them, each looked for while today has some. */
function lastTime(workouts: Workout[], id: string, today: WorkSet[], holds: HoldSet[]) {
  let last: WorkSet[] | null = null,
    lastHolds: HoldSet[] | null = null
  for (let i = workouts.length - 1; i >= 0 && ((today.length && !last) || (holds.length && !lastHolds)); i--) {
    const prev = (workouts[i]!.entries || []).find(e => e?.id === id)
    // One set to failure in a workout short on time is no last time to beat, or to fall short of.
    if (!prev || saysNothing(workouts[i], prev)) continue
    if (today.length && !last) {
      const sets = workSets(prev)
      if (sets.length) last = sets
    }
    if (holds.length && !lastHolds) {
      const sets = holdSets(prev)
      if (sets.length) lastHolds = sets
    }
  }
  return { last, lastHolds }
}

/** What the next session opens at: a lift's or a hold's, when the routine still progresses it. */
function nextTime(
  st: State,
  w: Workout,
  { entry, today, holds }: { entry: Entry; today: WorkSet[]; holds: HoldSet[] },
  slotIn: (routine: Routine) => RoutineSlot | undefined
) {
  let next: NextLift | null = null,
    nextHold: NextHold | null = null
  const routine = entry.rid ? (st.routines || []).find(r => r.id === entry.rid) : null
  const cfg = routine && !routine.excludeFromProgression && !entry.noProg && !w.noProg ? slotIn(routine) : null
  try {
    if (cfg && modeOf(cfg) === 'time')
      nextHold = holds.length ? nextHoldOf(buildPlannedEntry(st, cfg, routine), entry, holds) : null
    else if (cfg && today.length) next = nextLiftOf(buildPlannedEntry(st, cfg, routine), entry, today)
  } catch {
    /* a routine the builder cannot read keeps its row without a "next" */
  }
  return { next, nextHold }
}

type Built = ReturnType<typeof buildPlannedEntry>

// What Start will put in the first hold's row, and whether the plan moved it.
function nextHoldOf(built: Built, entry: Entry, holds: HoldSet[]): NextHold | null {
  const first = (Array.isArray(built.sets) ? built.sets : []).find(s => s && !isWarmupRow(s))
  const sec = Math.round(Number(first?.sec ?? built.target?.sec)) || 0
  if (!(sec > 0)) return null
  const was = Math.round(Number(entry.target?.sec)) || holds.reduce((m, s) => Math.max(m, s.sec), 0)
  const nw = Number(first?.w ?? built.target?.weight) || 0
  return {
    sec,
    w: nw > 0 ? nw : null,
    kind: holdKind(built, nw, top(holds), sec, was),
    ...(first?.side ? { side: true } : {})
  }
}

function holdKind(built: Built, nw: number, heaviest: number, sec: number, was: number): string {
  if (built.plan?.kind === 'deload') return 'deload'
  if (nw > heaviest + 1e-9) return 'up'
  if (nw < heaviest - 1e-9) return 'down'
  return sec > was ? 'up' : sec < was ? 'shorter' : 'hold'
}

// No progression (switched off, or pyramid sets, which never progress): the target's weight says
// nothing (a pyramid keeps it at 0, its weights are per set), so the next session is read off the
// rows Start will build, by their heaviest set, the same reference set the trend uses. Nothing to
// open at (no weight anywhere) says nothing, rather than "0 kg, lighter" for every lift
// (TestFlight 11-04).
function offTarget(built: Built, today: WorkSet[]) {
  const rows = (Array.isArray(built.sets) ? built.sets : []).filter(s => s && !isWarmupRow(s))
  const ref = rows.reduce<SetRow | null>((m, s) => (!m || (Number(s.w) || 0) > (Number(m.w) || 0) ? s : m), null)
  const rw = Number(ref?.w) || 0,
    rr = Math.round(Number(ref?.r)) || 0
  const nw = rw > 0 ? rw : null
  let nr: number | null = rr > 0 ? rr : null
  if (nw == null && top(today) > 0) nr = null
  return { nw, nr }
}

// A band lift says which bands it opens with; going to a heavier one is the step up.
function bandsMove(built: Built, entry: Entry) {
  const firstWork = (Array.isArray(built.sets) ? built.sets : []).find(s => s && !isWarmupRow(s))
  const nb = firstWork ? setBandsOf(firstWork) : []
  const todayBands =
    (entry.sets || [])
      .filter(s => s && s.done && !isWarmupRow(s))
      .map(setBandsOf)
      .filter(b => b.length)
      .at(-1) || []
  return { nb, bandUp: nb.length > 0 && todayBands.length > 0 && nb.join('+') !== todayBands.join('+') }
}

function nextLiftOf(built: Built, entry: Entry, today: WorkSet[]): NextLift | null {
  let nw: number | null | undefined = built.target?.weight,
    nr: number | null | undefined = built.target?.reps
  if (built.plan?.kind === 'off') ({ nw, nr } = offTarget(built, today))
  // Nothing on the bar today and nothing next time (a dip, a band curl): no "0 kg" either,
  // the way the Today line leaves it out (night QA 146).
  if (nw === 0 && top(today) === 0) nw = null
  const { nb, bandUp } = bandsMove(built, entry)
  if (nw == null && nr == null) return null
  return {
    w: nw ?? null,
    r: nr ?? null,
    sets: built.target?.sets ?? null,
    kind: liftKind(built, bandUp, nw, nr, today),
    ...(nb.length ? { bands: nb } : {})
  }
}

function liftKind(
  built: Built,
  bandUp: boolean,
  nw: number | null | undefined,
  nr: number | null | undefined,
  today: WorkSet[]
): string {
  if (built.plan?.kind === 'deload') return 'deload'
  if (bandUp) return 'up'
  if (nw != null) return nw > top(today) + 1e-9 ? 'up' : nw < top(today) - 1e-9 ? 'down' : 'hold'
  const topR = today.reduce((m, s) => Math.max(m, s.r), 0)
  if (nr != null && nr > topR) return 'up'
  return nr != null && nr < topR ? 'down' : 'hold'
}

/**
 * The cardio of `w` for the finish summary, which the rows above leave out: one row per cardio
 * exercise with the sets that were done, warm-ups included (a walk to warm up is still a walk).
 * The summary prints them with setLabel, so a treadmill's speed and incline read as logged.
 */
export function finishCardio(
  w: Pick<Workout, 'entries'> | null | undefined
): { id: string; target: Entry['target']; sets: SetRow[] }[] {
  const rows: { id: string; target: Entry['target']; sets: SetRow[] }[] = []
  for (const entry of w?.entries || []) {
    if (!entry?.id || modeOf({ ...(entry.target || {}), id: entry.id }) !== 'cardio') continue
    const sets = (Array.isArray(entry.sets) ? entry.sets : []).filter(
      s => s && s.done && (Number(s.min) > 0 || Number(s.speed) > 0)
    )
    if (sets.length) rows.push({ id: entry.id, target: entry.target, sets })
  }
  return rows
}
