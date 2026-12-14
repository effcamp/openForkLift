// Circuits, AMRAP, EMOM and intervals (#560, #725, #765): a group of exercises that runs on the
// clock instead of set by set. Pure and framework-free, so the timing rules are tested here and
// the player (components/CircuitPlayer.jsx, store/useCircuit.js) only shows what this decides.
//
// Where it lives: on the members of a group, like a superset's name and rest (lib/superset-meta.ts):
// every member of group `sg` carries the same `sgCircuit` ({ mode, rounds, ... }), so a reorder,
// a copy or the routine copied into a session keeps it with no second structure. A group of one is
// allowed for a circuit (a one-exercise EMOM is the most common EMOM there is), lib/history.js
// cleanupSg leaves its tag alone. The superset's own `sgRest` is the rest between rounds.
//
// The modes:
//   circuit    rounds over the stations; a reps station ends when you tap Done, a timed one by
//              itself; an optional rest between stations (`gap`) and the group's round rest.
//   amrap      the stations again and again until the time cap (`cap`) runs out; the score is
//              full rounds plus the reps of the round you were in.
//   emom       an interval every `every` seconds, `count` of them; interval n is station n mod
//              the number of stations, so one exercise and an alternating EMOM are the same thing.
//              Whatever is left of the interval after Done is the rest. No drift: interval n starts
//              at start + n × every, whatever happened before.
//   intervals  work / rest × rounds over the stations (Tabata is 20/10 × 8). `program: 'runwalk'`
//              is a run/walk ladder that moves up a level after every few finished sessions.
//
// The run is a list of steps (get ready, work, rest), each fixed in length or open (until Done).
// A step that ends by the clock hands over at its end time, never at the tick that noticed it, so
// a phone that was locked for three minutes wakes up exactly where the clock is.
import { isWarmupRow } from './workout-model.ts'
import { textOf } from './text.ts'

export type CircuitMode = 'circuit' | 'amrap' | 'emom' | 'intervals'
/** A group's clock, as stored on its members (`sgCircuit`): only the fields its mode reads. */
export type CircuitCfg =
  | { mode: 'circuit'; rounds: number; gap: number }
  | { mode: 'amrap'; cap: number }
  | { mode: 'emom'; every: number; count: number }
  | { mode: 'intervals'; work: number; rest: number; rounds: number; program?: 'runwalk'; level?: number; n?: number }
/** A run's copy: the group's rest between rounds goes with it. */
export type RunCfg = CircuitCfg & { roundRest?: number }
type CircuitOfMode<M extends CircuitMode> = Extract<RunCfg, { mode: M }>

/** A routine exercise or a session entry's target, as far as the clock reads and writes it. */
export interface CircuitMember {
  sg?: string | null
  sgName?: string
  sgRest?: number
  sgCircuit?: unknown
  sets?: unknown
  preType?: unknown
  [key: string]: unknown
}
/** What one station asks for in one round. */
export interface Station {
  idx: number
  id: string | undefined
  mode: string
  reps: number
  w: number
  sec: number
  m: number
  base: number
  side?: 'L' | 'R'
  slot: number
  slots: number
  /** After the left side of a per-side hold: the pause before the right. */
  afterRest?: number
}
/** One step of a run: get ready, a station's work, or a rest. `sec` null for an open step. */
export interface Step {
  k: 'prep' | 'work' | 'rest'
  m: number
  r: number
  sec: number | null
  emom?: true
  /** The side of a per-side station's work; true on the pause between the sides. */
  side?: 'L' | 'R' | true
  round?: boolean
  warm?: true
}
/** One station's work in a round, as the run logged it. */
export interface RunLogEntry {
  i: number
  m: number
  r: number
  from: number
  to: number
  reps: number
  w?: number
  skipped?: true
}
export interface Run {
  v: 1
  wid: string | null
  sg: string | null
  unit: number[]
  cfg: RunCfg
  stations: Station[]
  i: number
  at: number
  startedAt: number
  paused: number | null
  capEndsAt: number | null
  split: number | null
  log: RunLogEntry[]
  ended: 'done' | 'cap' | 'stopped' | null
  endedAt?: number
  workFrom?: number
  partial?: { m: number; r: number } | null
  /** What you changed on the player, per station; a run kept from before it has none. */
  adj?: Record<number, { reps?: number; w?: number } | undefined>
}
/** What a tick, a Done or a Skip set off, for the player and the sounds. */
export interface RunEvent {
  type: 'step' | 'end' | 'work' | 'skip' | 'split'
  at?: number
  reason?: 'done' | 'cap' | 'stopped'
  step?: Step
  i?: number
  m?: number
  r?: number
  from?: number
  to?: number
  reps?: number
  w?: number
  skipped?: true
  sec?: number
}

export const CIRCUIT_MODES: readonly CircuitMode[] = ['circuit', 'amrap', 'emom', 'intervals']
export const PREP_SEC = 10
// The run/walk ladder (our own): run seconds, walk seconds, repeats; a 5 minute brisk walk first.
// Three finished sessions on a level move it up one (RUNWALK_SESSIONS).
export const RUNWALK = [
  { work: 60, rest: 90, rounds: 8 },
  { work: 90, rest: 90, rounds: 7 },
  { work: 120, rest: 90, rounds: 6 },
  { work: 180, rest: 90, rounds: 5 },
  { work: 300, rest: 120, rounds: 4 },
  { work: 480, rest: 120, rounds: 3 },
  { work: 600, rest: 120, rounds: 2 },
  { work: 900, rest: 120, rounds: 2 },
  { work: 1500, rest: 0, rounds: 1 },
  { work: 1800, rest: 0, rounds: 1 }
]
export const RUNWALK_WARM = 300
export const RUNWALK_SESSIONS = 3

const LIMITS: Record<string, Limit> = {
  rounds: [1, 50, 3],
  cap: [60, 3600, 600],
  every: [10, 600, 60],
  count: [1, 99, 10],
  work: [5, 3600, 20],
  rest: [0, 600, 10],
  gap: [0, 300, 0]
}
type Limit = readonly [number, number, number]
const clampInt = (v: unknown, [lo, hi, def]: Limit = [0, 0, 0]): number => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def
}

/** A clean config, or null for anything that is not a circuit. Only the fields the mode reads. */
export function cleanCircuit(raw: unknown): CircuitCfg | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  const mode = CIRCUIT_MODES.find(m => m === c.mode)
  if (!mode) return null
  if (mode === 'circuit') return { mode, rounds: clampInt(c.rounds, LIMITS.rounds), gap: clampInt(c.gap, LIMITS.gap) }
  if (mode === 'amrap') return { mode, cap: clampInt(c.cap, LIMITS.cap) }
  if (mode === 'emom') return { mode, every: clampInt(c.every, LIMITS.every), count: clampInt(c.count, LIMITS.count) }
  if (c.program === 'runwalk') {
    const level = clampInt(c.level, [1, RUNWALK.length, 1])
    const n = clampInt(c.n, [0, RUNWALK_SESSIONS - 1, 0])
    return { mode, program: 'runwalk', level, n, ...(RUNWALK[level - 1] ?? { work: 0, rest: 0, rounds: 1 }) }
  }
  return {
    mode: 'intervals',
    work: clampInt(c.work, LIMITS.work),
    rest: clampInt(c.rest, LIMITS.rest),
    rounds: clampInt(c.rounds, [1, 50, 8])
  }
}

/** The defaults a mode opens with when it is picked. */
export function defaultCircuit(mode: string): CircuitCfg | null {
  if (mode === 'runwalk') return cleanCircuit({ mode: 'intervals', program: 'runwalk', level: 1 })
  if (mode === 'tabata') return cleanCircuit({ mode: 'intervals', work: 20, rest: 10, rounds: 8 })
  if (mode === 'circuit') return cleanCircuit({ mode, rounds: 3, gap: 15 })
  return cleanCircuit({ mode })
}

/** The circuit of the group around `unit` (indices into `list`), or null. `onTarget` for session entries. */
export function circuitOf(
  list: readonly (CircuitMember & { target?: CircuitMember | null })[] | null | undefined | readonly unknown[],
  unit: readonly number[] | null | undefined,
  { onTarget = false }: { onTarget?: boolean } = {}
): CircuitCfg | null {
  for (const idx of unit ?? []) {
    const item = list?.[idx] as (CircuitMember & { target?: CircuitMember | null }) | null | undefined
    const f = (onTarget ? item?.target : item) ?? {}
    const c = cleanCircuit(f.sgCircuit)
    if (c) return c
  }
  return null
}

/** Writes `cfg` onto every member of group `sg` in a routine's `ex` (null clears it). */
export function setCircuit<T extends readonly (CircuitMember | null | undefined)[] | null | undefined>(
  ex: T,
  sg: string | null | undefined,
  cfg: unknown
): T {
  const clean = cleanCircuit(cfg)
  for (const e of ex || []) {
    if (!e || !sg || e.sg !== sg) continue
    if (clean) e.sgCircuit = { ...clean }
    else delete e.sgCircuit
  }
  return ex
}

/**
 * Plan → routine → Routine type (views/RoutineEdit.jsx) puts every exercise into one group and gives
 * each as many sets as the clock has rounds. Before that, each exercise keeps what it was as a
 * regular routine (`preType`: its sets and its own superset), so picking Regular again gives the
 * routine back the way it was instead of eight sets of everything in one giant superset. Switching
 * from one type to another keeps the first copy. Mutates and returns `ex`.
 */
export function rememberRegular<T extends readonly (CircuitMember | null | undefined)[] | null | undefined>(ex: T): T {
  for (const e of ex || []) {
    if (!e || e.preType) continue
    e.preType = {
      sets: e.sets,
      sg: e.sg || null,
      ...(e.sgName ? { sgName: e.sgName } : {}),
      ...(e.sgRest ? { sgRest: e.sgRest } : {})
    }
  }
  return ex
}
/** Back to a regular routine: the clock off, each exercise's own sets and superset back. An exercise
 *  added while it ran on the clock leaves the routine's group. The caller tidies the groups. */
export function restoreRegular<T extends readonly (CircuitMember | null | undefined)[] | null | undefined>(ex: T): T {
  const typeSg = new Set((ex || []).filter(e => e?.sgCircuit && e.sg).map(e => e?.sg))
  for (const e of ex || []) {
    if (!e) continue
    delete e.sgCircuit
    const was = e.preType as { sets?: unknown; sg?: string | null; sgName?: string; sgRest?: number } | null | undefined
    delete e.preType
    if (!was || typeof was !== 'object') {
      if (typeSg.has(e.sg)) {
        delete e.sg
        delete e.sgName
        delete e.sgRest
      }
      continue
    }
    if (Number(was.sets) > 0) e.sets = was.sets
    if (was.sg) e.sg = was.sg
    else delete e.sg
    if (was.sgName) e.sgName = was.sgName
    else delete e.sgName
    if (was.sgRest) e.sgRest = was.sgRest
    else delete e.sgRest
  }
  return ex
}

/** How many rows each station needs before the run starts (AMRAP grows them as it goes). */
export function roundsPerStation(cfg: CircuitCfg | null | undefined, stations: number): number {
  const n = Math.max(1, stations || 1)
  if (!cfg) return 0
  if (cfg.mode === 'emom') return Math.ceil(cfg.count / n)
  if (cfg.mode === 'amrap') return 1
  return cfg.rounds
}

/* ---------- the plan: stations and steps ---------- */

/**
 * The stations of a group in a running session: what each one asks for in one round. `mode` is
 * the exercise's own (reps, time, cardio); `sec` a timed station's own length in a circuit/AMRAP.
 *
 * A timed hold with "per side" (#1394) is two stations, left and right, each with its own
 * step: the hold is done once per side, so one station per round would run it once. `slot` and
 * `slots` say where each side's row sits in the round, which is how logStation writes two rows.
 */
type SessionEntry = { id?: string; sets?: Record<string, unknown>[]; target?: Record<string, unknown> | null }
export function stationsOf(
  entries: readonly (SessionEntry | null | undefined)[] | null | undefined,
  unit: readonly number[] | null | undefined,
  modeOf?: ((ex: Record<string, unknown>) => string) | null
): Station[] {
  const out: Station[] = []
  for (const idx of unit ?? []) {
    const e: SessionEntry = entries?.[idx] ?? {}
    const rows = (e.sets ?? []).filter(s => !isWarmupRow(s))
    const target = e.target ?? {}
    const mode = modeOf ? modeOf({ ...target, id: e.id }) : textOf(target.mode || 'reps')
    const base = rows.filter(s => s.done).length
    const perSide = mode === 'time' && !!target.side
    const sides: ('L' | 'R' | undefined)[] = perSide ? ['L', 'R'] : [undefined]
    sides.forEach((side, slot) => {
      const mine = side ? (rows.find(s => !s.done && s.side === side) ?? rows.find(s => s.side === side) ?? null) : null
      const first: Record<string, unknown> = mine ?? rows.find(s => !s.done) ?? rows[0] ?? {}
      out.push({
        idx,
        id: e.id,
        mode,
        reps: Math.max(0, Math.round(Number(first.r ?? target.reps) || 0)),
        w: Number(first.w) || 0,
        sec: Math.max(0, Math.round(Number(first.sec ?? target.sec) || 0)),
        // A carry or a sled station (#1011): its metres per round.
        m: Math.max(0, Math.round(Number(first.m ?? target.m) || 0)),
        // Rows already ticked before the clock started (by hand, or a run before this one): the
        // run's rounds are written after them, never over them.
        base,
        ...(side ? { side } : {}),
        slot,
        slots: sides.length,
        // The break between the two sides of a hold, as the exercise's own settings say.
        ...(side === 'L' ? { afterRest: sideRestOf(target) } : {})
      })
    })
  }
  return out
}

/** The brief pause between the sides of a per-side hold: its own number, else the 10 s switch. */
function sideRestOf(target: Record<string, unknown> | null | undefined): number {
  if (target?.sideRestOff === true) return 0
  const own = Math.round(Number(target?.sideRestSec)) || 0
  return own > 0 ? own : 10
}

/**
 * One circuit round as the steps it really is: each station's work, the gap after it (or the break
 * between the sides of a hold, #1394), and the round rest at the end when the group has one.
 */
type Segment = { k: 'work' | 'rest'; m: number; sec?: number; side?: true; round?: true }
function roundSegments(cfg: CircuitOfMode<'circuit'>, stations: readonly Partial<Station>[] | number): Segment[] {
  // A caller that only has the station count (a routine's rows before a run) still gets the
  // right shape: numbered stations with no per-side break, which only a station can carry.
  const list: readonly Partial<Station>[] =
    typeof stations === 'number' ? Array.from({ length: Math.max(0, stations || 0) }, () => ({})) : stations
  const segs: Segment[] = []
  list.forEach((s, m) => {
    segs.push({ k: 'work', m })
    // A side rest that is set at all wins over the station gap, zero included (#1394).
    if (s.afterRest != null) {
      if (s.afterRest > 0) segs.push({ k: 'rest', m, sec: s.afterRest, side: true })
    } else if (cfg.gap > 0 && m < list.length - 1) segs.push({ k: 'rest', m, sec: cfg.gap })
  })
  if ((cfg.roundRest ?? 0) > 0) segs.push({ k: 'rest', m: 0, sec: cfg.roundRest, round: true })
  return segs
}

/** How many steps the run has (Infinity for AMRAP, which ends on its cap). */
export function stepCount(cfg: RunCfg | null | undefined, n: number, stations?: readonly Partial<Station>[]): number {
  if (!cfg || !n) return 0
  if (cfg.mode === 'amrap') return Infinity
  return 1 + bodyCount(cfg, n, stations)
}
const warmOf = (cfg: RunCfg): number => (cfg.mode === 'intervals' && cfg.program === 'runwalk' ? RUNWALK_WARM : 0)
function bodyCount(cfg: RunCfg, n: number, stations: readonly Partial<Station>[] | undefined): number {
  if (cfg.mode === 'emom') return cfg.count
  // The round rest is in every round but the last one.
  if (cfg.mode === 'circuit')
    return cfg.rounds * roundSegments(cfg, stations ?? n).length - ((cfg.roundRest ?? 0) > 0 ? 1 : 0)
  if (cfg.mode === 'amrap') return Infinity
  // intervals: work and rest after every work but the last; the warm-up walk first
  return (warmOf(cfg) ? 1 : 0) + cfg.rounds * n + (cfg.rest > 0 ? cfg.rounds * n - 1 : 0)
}

/**
 * Step `i` of the run: { k: 'prep' | 'work' | 'rest', m (station), r (round), sec (null: open),
 * round (a rest between rounds), warm (the run/walk warm-up) }. `stations` from stationsOf;
 * `cfg.roundRest` the group's rest between rounds. Null past the end.
 */
export function stepAt(
  cfg: RunCfg | null | undefined,
  list: readonly Station[] | null | undefined,
  i: number
): Step | null {
  const stations = list ?? []
  const n = stations.length
  if (!cfg || !n || i < 0 || i >= stepCount(cfg, n, stations)) return null
  if (i === 0) return { k: 'prep', m: 0, r: 0, sec: PREP_SEC }
  let j = i - 1
  const own = (m: number): number | null => {
    const s = stations[m]
    return s?.mode === 'time' && s.sec > 0 ? s.sec : null
  }
  if (cfg.mode === 'amrap') {
    const m = j % n
    return { k: 'work', m, r: Math.floor(j / n), sec: own(m) }
  }
  if (cfg.mode === 'emom') return { k: 'work', m: j % n, r: Math.floor(j / n), sec: cfg.every, emom: true }
  if (cfg.mode === 'circuit') {
    const segs = roundSegments(cfg, stations)
    const r = Math.floor(j / segs.length)
    const seg = segs[j % segs.length] ?? { k: 'rest', m: 0 }
    if (seg.k === 'work')
      return {
        k: 'work',
        m: seg.m,
        r,
        sec: own(seg.m),
        ...(stations[seg.m]?.side ? { side: stations[seg.m]?.side } : {})
      }
    return seg.round
      ? { k: 'rest', m: seg.m, r: r + 1, sec: seg.sec ?? null, round: true }
      : { k: 'rest', m: seg.m, r, sec: seg.sec ?? null, ...(seg.side ? { side: true } : {}) }
  }
  // intervals
  const warm = warmOf(cfg)
  if (warm) {
    if (j === 0) return { k: 'rest', m: 0, r: 0, sec: warm, warm: true }
    j -= 1
  }
  if (cfg.rest > 0) {
    const w = Math.floor(j / 2)
    const m = w % n,
      r = Math.floor(w / n)
    if (j % 2 === 0) return { k: 'work', m, r, sec: cfg.work }
    const next = w + 1
    const round = next % n === 0
    return {
      k: 'rest',
      m: next % n,
      r: Math.floor(next / n),
      sec: round && (cfg.roundRest ?? 0) > 0 ? (cfg.roundRest ?? 0) : cfg.rest,
      round
    }
  }
  return { k: 'work', m: j % n, r: Math.floor(j / n), sec: cfg.work }
}

/** The next work step after step `i` (what "Up next" shows), or null. */
export function nextWorkAfter(
  cfg: RunCfg | null | undefined,
  stations: readonly Station[] | null | undefined,
  i: number
): Step | null {
  for (let k = i + 1; k < i + 4 + (stations?.length || 0) * 2; k++) {
    const s = stepAt(cfg, stations, k)
    if (!s) return null
    if (s.k === 'work') return s
  }
  return null
}

/** The whole run's length in seconds when every step is fixed (EMOM, intervals; AMRAP: its cap), else null. */
export function plannedLength(cfg: RunCfg | null | undefined, stations: readonly Station[]): number | null {
  if (!cfg) return null
  if (cfg.mode === 'amrap') return cfg.cap
  const total = stepCount(cfg, stations.length, stations)
  let sec = 0
  for (let i = 1; i < total; i++) {
    const s = stepAt(cfg, stations, i)
    if (s?.sec == null) return null
    sec += s.sec
  }
  return sec
}

/* ---------- the run ---------- */

/**
 * A new run, waiting on its first step (get ready). Plain data: it is kept across a reload.
 * `adj` holds what you changed on the player (reps, weight per station) for the rounds to come.
 */
export function startRun(
  {
    wid,
    sg,
    unit,
    cfg,
    stations,
    roundRest = 0
  }: {
    wid?: string | null
    sg?: string | null
    unit: readonly number[]
    cfg: unknown
    stations: Station[]
    roundRest?: number
  },
  now: number = Date.now()
): Run {
  // A config that does not clean up makes a run with no steps, as `{ ...null }` always did.
  const c = { ...cleanCircuit(cfg), ...(roundRest > 0 ? { roundRest: Math.round(roundRest) } : {}) } as RunCfg
  return {
    v: 1,
    wid: wid ?? null,
    sg: sg ?? null,
    unit: [...unit],
    cfg: c,
    stations,
    i: 0,
    at: now,
    startedAt: now,
    paused: null,
    capEndsAt: null,
    split: null,
    log: [],
    ended: null,
    adj: {}
  }
}

export const runStep = (run: Run | null | undefined): Step | null => (run ? stepAt(run.cfg, run.stations, run.i) : null)

/** When the current step ends by the clock (ms), or null for an open step / a paused run. */
export function stepEndsAt(run: Run | null | undefined): number | null {
  const s = runStep(run)
  if (!run || s?.sec == null) return null
  return run.at + s.sec * 1000
}

/** Seconds left in the current step (or on the AMRAP cap for an open step), at `now`. */
export function leftOf(run: Run | null | undefined, now: number = Date.now()): number | null {
  const t = run?.paused ?? now
  const end = stepEndsAt(run)
  if (end != null) return Math.max(0, Math.ceil((end - t) / 1000))
  if (run?.capEndsAt) return Math.max(0, Math.ceil((run.capEndsAt - t) / 1000))
  return null
}

/** Seconds since the work began (after get ready), for an open count-up. */
export function elapsedOf(run: Run | null | undefined, now: number = Date.now()): number {
  const t = run?.paused ?? now
  const from = run?.workFrom
  return from == null ? 0 : Math.max(0, Math.floor((t - from) / 1000))
}

function begin(run: Run, i: number, at: number, events: RunEvent[]): void {
  const step = stepAt(run.cfg, run.stations, i)
  if (!step) {
    run.ended = run.ended || 'done'
    run.endedAt = at
    events.push({ type: 'end', reason: 'done', at })
    return
  }
  run.i = i
  run.at = at
  run.split = null
  if (step.k !== 'prep' && run.workFrom == null) run.workFrom = at
  // The AMRAP cap starts with the first work step, never during get ready.
  if (run.cfg.mode === 'amrap' && step.k === 'work' && run.capEndsAt == null) run.capEndsAt = at + run.cfg.cap * 1000
  events.push({ type: 'step', step, i, at })
}

function closeWork(run: Run, at: number, events: RunEvent[], { skipped = false }: { skipped?: boolean } = {}): void {
  const step = runStep(run)
  if (step?.k !== 'work') return
  // An EMOM interval is logged at Done (its split); its end only moves the clock on.
  if (step.emom && run.split && run.log.at(-1)?.i === run.i) return
  const from = run.at
  // EMOM: the work ended at Done (the split), the rest of the minute was rest.
  const to = step.emom && run.split ? run.split : at
  const now: Partial<Station> = stationNow(run, step.m) ?? {}
  const entry: RunLogEntry = {
    i: run.i,
    m: step.m,
    r: step.r,
    from,
    to,
    reps: now.reps || 0,
    ...(now.w ? { w: now.w } : {}),
    ...(skipped ? { skipped: true } : {})
  }
  run.log.push(entry)
  events.push({ type: skipped ? 'skip' : 'work', ...entry, sec: Math.max(1, Math.round((to - from) / 1000)) })
}

/**
 * Moves the clock to `now`: every fixed step whose time ran out is closed at its own end and the
 * next one begins there, and the AMRAP cap ends the run at the cap. `{ run, events }`, run copied.
 */
export function tickRun<R extends Run | null | undefined>(
  prev: R,
  now: number = Date.now()
): { run: R; events: RunEvent[] } {
  if (!prev || prev.ended || prev.paused != null) return { run: prev, events: [] }
  const run: Run = { ...prev, log: [...prev.log] }
  const events: RunEvent[] = []
  for (let guard = 0; guard < 2000 && !run.ended; guard++) {
    const end = stepEndsAt(run)
    const cap = run.capEndsAt
    if (cap != null && now >= cap && (end == null || cap <= end)) {
      // Time: an open station is the partial one (its reps are asked for afterwards).
      const step = runStep(run)
      run.ended = 'cap'
      run.endedAt = cap
      run.partial = step?.k === 'work' ? { m: step.m, r: step.r } : null
      events.push({ type: 'end', reason: 'cap', at: cap })
      break
    }
    if (end == null || now < end) break
    closeWork(run, end, events)
    begin(run, run.i + 1, end, events)
  }
  return { run: run as R, events }
}

// Ended or paused: Done and Skip leave it as it is.
const standsStill = (run: Run): boolean => !!run.ended || run.paused != null

/**
 * Done on the current station. An open step closes now and the next begins; an EMOM interval
 * only notes when you finished (the rest of it is rest). Get ready and rests: go now.
 */
export function doneStep<R extends Run | null | undefined>(
  prev: R,
  now: number = Date.now()
): { run: R | Run; events: RunEvent[] } {
  const ticked = tickRun(prev, now)
  if (!ticked.run || standsStill(ticked.run)) return ticked
  const run = { ...ticked.run, log: [...ticked.run.log] }
  const events = [...ticked.events]
  const step = runStep(run)
  if (!step) return { run, events }
  if (step.k === 'work' && step.emom) {
    if (!run.split) {
      run.split = now
      closeWork(run, now, events)
      events.push({ type: 'split', i: run.i, at: now })
    }
    return { run, events }
  }
  if (step.k === 'work') closeWork(run, now, events)
  begin(run, run.i + 1, now, events)
  return { run, events }
}

/** Skip: a station is left out (nothing logged), a rest or get ready ends now. */
export function skipStep<R extends Run | null | undefined>(
  prev: R,
  now: number = Date.now()
): { run: R | Run; events: RunEvent[] } {
  const ticked = tickRun(prev, now)
  if (!ticked.run || standsStill(ticked.run)) return ticked
  const run = { ...ticked.run, log: [...ticked.run.log] }
  const events = [...ticked.events]
  const step = runStep(run)
  if (!step) return { run, events }
  if (step.k === 'work') {
    // An EMOM interval you already finished keeps its reps: Skip just starts the next one now.
    if (step.emom && run.split) closeWork(run, now, events)
    else closeWork(run, now, events, { skipped: true })
  }
  begin(run, run.i + 1, now, events)
  return { run, events }
}

export function pauseRun<R extends Run | null | undefined>(run: R, now: number = Date.now()): R | Run {
  if (!run || run.ended || run.paused != null) return run
  return { ...tickRun(run, now).run, paused: now }
}

/** Resume: every clock of the run moves out by the time it stood still. */
export function resumeRun<R extends Run | null | undefined>(run: R, now: number = Date.now()): R | Run {
  if (run?.paused == null) return run
  const d = Math.max(0, now - run.paused)
  const mv = <V extends number | null | undefined>(v: V): V => (v == null ? v : ((v + d) as V))
  return {
    ...run,
    paused: null,
    at: run.at + d,
    split: mv(run.split),
    capEndsAt: mv(run.capEndsAt),
    workFrom: mv(run.workFrom),
    startedAt: run.startedAt + d,
    log: run.log.map(x => ({ ...x }))
  }
}

/** Stop here: the run ends now with what was logged. */
export function stopRun<R extends Run | null | undefined>(
  prev: R,
  now: number = Date.now()
): { run: R | Run; events: RunEvent[] } {
  if (!prev || prev.ended) return { run: prev, events: [] }
  const t = prev.paused ?? now
  const { run: r0, events } = tickRun({ ...prev, paused: null }, t)
  const run: Run = { ...r0, log: [...r0.log] }
  if (!run.ended) {
    const step = runStep(run)
    run.ended = 'stopped'
    run.endedAt = t
    run.partial = step?.k === 'work' && !step.emom ? { m: step.m, r: step.r } : null
    // An EMOM interval you finished before stopping counts.
    if (step?.k === 'work' && step.emom && run.split) closeWork(run, t, events)
    events.push({ type: 'end', reason: 'stopped', at: t })
  }
  return { run, events }
}

/** What the player shows for station `m` this round: its plan with your changes on the player. */
export function stationNow(run: Run | null | undefined, m: number): Station | null {
  const s = run?.stations?.[m]
  if (!s) return null
  const a = run.adj?.[m] ?? {}
  return { ...s, ...(a.reps != null ? { reps: a.reps } : {}), ...(a.w != null ? { w: a.w } : {}) }
}

/* ---------- writing it into the session ---------- */

/**
 * Logs one finished station into the session entries (a draft): the r-th work row of the
 * station's exercise is ticked with the reps and weight it was done at, a timed one with the
 * seconds it ran, cardio with its minutes. Rows are added when the plan had fewer (AMRAP, and a
 * routine whose set count did not match the rounds).
 */
export function logStation(
  entries: readonly ({ sets?: Record<string, unknown>[] } | null | undefined)[] | null | undefined,
  station: Station,
  r: number,
  { reps, w, sec, at }: { reps: number; w?: number | null; sec: number; at: number }
): void {
  const e = entries?.[station.idx]
  if (!e) return
  if (!Array.isArray(e.sets)) e.sets = []
  const sets = e.sets
  const workIdx = () => sets.map((s, i) => (isWarmupRow(s) ? -1 : i)).filter(i => i >= 0)
  // A per-side hold has one row per side per round (#1394): left, right, left, right.
  const at0 = (station.base || 0) + r * (station.slots || 1) + (station.slot || 0)
  let rows = workIdx()
  while (rows.length <= at0) {
    const last = rows.length ? sets[rows.at(-1) ?? 0] : {}
    const { done: _d, at: _a, rpe: _r, note: _n, ...shape } = last ?? {}
    sets.push({ ...shape, done: false })
    rows = workIdx()
  }
  const row = sets[rows[at0] ?? -1]
  if (!row) return
  row.done = true
  row.at = at
  // A hold's sides are separate rows, so each keeps its own duration and label.
  if (station.side) row.side = station.side
  if (station.mode === 'time') row.sec = Math.max(1, Math.round(sec))
  else if (station.mode === 'cardio') row.min = Math.max(0.1, Math.round(sec / 6) / 10)
  else if (station.mode === 'distance') {
    if (station.m > 0 && !(Number(row.m) > 0)) row.m = station.m
  } else row.r = Math.max(0, Math.round(reps))
  if (station.mode !== 'cardio' && w != null) row.w = w
}

/** The work rows a finished run left unticked go: the circuit is over, nothing is owed. */
export function trimUnlogged(
  entries: readonly ({ sets?: Record<string, unknown>[] } | null | undefined)[] | null | undefined,
  unit: readonly number[] | null | undefined
): void {
  for (const idx of unit ?? []) {
    const e = entries?.[idx]
    if (!e || !Array.isArray(e.sets)) continue
    e.sets = e.sets.filter(s => isWarmupRow(s) || s.done)
  }
}

/* ---------- the result ---------- */

/**
 * What the workout keeps of a run: `{ sg, mode, ids, rounds, extra, roundTimes, sec, cfg, ended }`.
 * `rounds` full rounds done (every station logged), `extra` the reps of the round after them (the
 * AMRAP score's "+ 4"), `roundTimes` the seconds each full round took from its first station to
 * its last, rests between stations included, the round rest not. `partialReps` from the player's
 * "how many did you get" for the station the cap caught you in.
 */
/** What a finished run leaves on the saved workout (`circuits`). */
export interface CircuitResult {
  sg: string | null
  mode: CircuitMode
  ids: (string | undefined)[]
  rounds: number
  extra: number
  roundTimes: number[]
  sec: number
  cfg: CircuitCfg
  ended: 'done' | 'cap' | 'stopped'
  name?: string
  stations: { id: string | undefined; done: number }[]
  advance?: ProgramAdvance | null
}
export function runResult(
  run: Run,
  { partialReps = 0, name = '' }: { partialReps?: unknown; name?: unknown } = {}
): CircuitResult {
  const n = run.stations.length
  const work = run.log.filter(x => !x.skipped)
  const byRound = new Map<number, RunLogEntry[]>()
  for (const x of work) {
    const g = byRound.get(x.r) ?? []
    g.push(x)
    byRound.set(x.r, g)
  }
  let rounds = 0
  const roundTimes: number[] = []
  for (let r = 0; byRound.has(r) && new Set((byRound.get(r) ?? []).map(x => x.m)).size === n; r++) {
    rounds++
    const g = byRound.get(r) ?? []
    roundTimes.push(Math.max(1, Math.round((Math.max(...g.map(x => x.to)) - Math.min(...g.map(x => x.from))) / 1000)))
  }
  let extra = 0
  for (const x of byRound.get(rounds) ?? [])
    if (run.stations[x.m]?.mode === 'reps') extra += Math.max(0, Math.round(x.reps || 0))
  extra += Math.max(0, Math.round(Number(partialReps) || 0))
  const from = run.workFrom ?? run.startedAt
  const sec = Math.max(0, Math.round(((run.endedAt ?? from) - from) / 1000))
  const { roundRest: _rr, ...cfg } = run.cfg
  const clean = textOf(name || '')
    .trim()
    .slice(0, 40)
  return {
    sg: run.sg,
    mode: run.cfg.mode,
    ids: [...new Set(run.stations.map(s => s.id))],
    rounds,
    extra,
    roundTimes,
    sec,
    cfg,
    ended: run.ended || 'stopped',
    ...(clean ? { name: clean } : {}),
    stations: run.stations.map((s, m) => ({ id: s.id, done: work.filter(x => x.m === m).length }))
  }
}

/** True when a run/walk session was finished as planned (every step, not stopped early). */
export const finishedAsPlanned = (result: { ended?: string } | null | undefined): boolean => result?.ended === 'done'

/** The run/walk program after a session: three finished sessions move it up a level. */
export function nextProgram(cfg: unknown, result: { ended?: string } | null | undefined): CircuitCfg | null {
  const c = cleanCircuit(cfg)
  if (c?.mode !== 'intervals' || c.program !== 'runwalk' || !finishedAsPlanned(result)) return c
  const n = (c.n ?? 0) + 1
  if (n < RUNWALK_SESSIONS) return { ...c, n }
  return cleanCircuit({
    mode: 'intervals',
    program: 'runwalk',
    level: Math.min(RUNWALK.length, (c.level ?? 1) + 1),
    n: 0
  })
}

/**
 * What a finished run/walk session earns its routine, as a step to take once the workout is
 * saved: { rid, sg, from, to }, or null when it earns nothing (stopped early, not a run/walk, no
 * routine, already at the top). The finished run only notes it on the session (store/useCircuit.js
 * finish); the routine moves when the workout is finished and saved (applyProgramAdvances), so a
 * workout that is then discarded leaves the ladder where it was.
 */
export interface ProgramAdvance {
  rid: string
  sg: string
  from: CircuitCfg
  to: CircuitCfg
}
export function programAdvance(
  cfg: unknown,
  result: { sg?: string | null; ended?: string } | null | undefined,
  rid: string | null | undefined
): ProgramAdvance | null {
  const from = cleanCircuit(cfg)
  if (from?.mode !== 'intervals' || from.program !== 'runwalk' || rid == null || !result?.sg) return null
  const to = nextProgram(cfg, result)
  if (!to || JSON.stringify(to) === JSON.stringify(from)) return null
  return { rid, sg: result.sg, from, to }
}

/**
 * The steps noted on a session's circuit results (programAdvance), taken on `routines` (mutated).
 * Only from where the step was noted: a routine edited since, or a step already taken (the same
 * session saved again after a reopen), is left as it is. Returns how many routines moved.
 */
export function applyProgramAdvances(
  routines: readonly ({ id?: string; ex?: (CircuitMember | null)[] } | null | undefined)[] | null | undefined,
  circuits: unknown
): number {
  let moved = 0
  for (const c of Array.isArray(circuits)
    ? (circuits as ({ advance?: Partial<ProgramAdvance> | null } | null)[])
    : []) {
    const a = c?.advance
    if (!a?.sg) continue
    const r = (routines ?? []).find(x => x?.id === a.rid)
    const slot = r?.ex?.find(e => e && e.sg === a.sg)
    if (!r?.ex || !slot || JSON.stringify(cleanCircuit(slot.sgCircuit)) !== JSON.stringify(cleanCircuit(a.from)))
      continue
    setCircuit(r.ex, a.sg, a.to)
    moved++
  }
  return moved
}

/** The circuit results as a saved workout keeps them: without the step for the routine. */
export const withoutAdvances = <C extends object | null | undefined>(
  circuits: readonly C[]
): (C | Omit<NonNullable<C>, 'advance'>)[] =>
  circuits.map(c => {
    if (!c || !('advance' in c)) return c
    const { advance: _a, ...rest } = c
    return rest
  })

/** The last result of the same circuit (same mode, same exercises) before workout `beforeId`, or null. */
type ResultKey = { mode?: unknown; ids?: readonly unknown[] }
export function previousResult<C extends ResultKey>(
  workouts: readonly ({ id?: string; circuits?: C[] } | null | undefined)[] | null | undefined,
  result: ResultKey,
  beforeId: string | null = null
): C | null {
  const key = (r: ResultKey) => textOf(r.mode) + '|' + (r.ids ?? []).join(',')
  const want = key(result)
  // Array.isArray would widen the list to any[].
  const list: readonly ({ id?: string; circuits?: C[] } | null | undefined)[] = Array.isArray(workouts) ? workouts : []
  for (let i = list.length - 1; i >= 0; i--) {
    const w = list[i]
    if (!w || (beforeId != null && w.id === beforeId)) continue
    for (const c of w.circuits ?? []) if (key(c) === want) return c
  }
  return null
}

/**
 * Today against last time, one line's worth: AMRAP by score, the others by round time.
 * `{ kind: 'score', delta }` (reps of difference, rounds × stations' reps not needed: a round
 * counts as more than any extra), or `{ kind: 'round', round, delta }` for the round that moved
 * most (negative: faster), or null.
 */
export type Compared =
  | { kind: 'rounds'; delta: number }
  | { kind: 'reps'; delta: number }
  | { kind: 'round'; round: number; delta: number }
  | { kind: 'same' }
type Comparable = { mode?: string; rounds?: number; extra?: number; roundTimes?: number[] }
export function compareResult(
  today: Comparable | null | undefined,
  last: Comparable | null | undefined
): Compared | null {
  if (!today || !last) return null
  if (today.mode === 'amrap') {
    if (today.rounds !== last.rounds) return { kind: 'rounds', delta: Number(today.rounds) - Number(last.rounds) }
    if (today.extra !== last.extra) return { kind: 'reps', delta: Number(today.extra) - Number(last.extra) }
    return { kind: 'same' }
  }
  let best: { kind: 'round'; round: number; delta: number } | null = null
  const k = Math.min(today.roundTimes?.length || 0, last.roundTimes?.length || 0)
  for (let r = 0; r < k; r++) {
    const delta = Number(today.roundTimes?.[r]) - Number(last.roundTimes?.[r])
    if (!best || Math.abs(delta) > Math.abs(best.delta)) best = { kind: 'round', round: r + 1, delta }
  }
  return best && best.delta !== 0 ? best : best ? { kind: 'same' } : null
}

/**
 * Next time, per station (the simple part of progression): a bodyweight or unloaded reps station
 * that hit its reps in every round it was done gets one more rep, a timed station of a circuit or
 * AMRAP five more seconds. Loaded stations are left to the progression engine, which already
 * moves their weight from these same sets. `[{ idx, id, field: 'reps' | 'sec', from, to }]`.
 */
export interface StationSuggestion {
  idx: number
  id: string | undefined
  field: 'reps' | 'sec'
  from: number
  to: number
}
export function stationSuggestions(
  run: Run | null | undefined,
  entries: readonly ({ sets?: Record<string, unknown>[] } | null | undefined)[] | null | undefined
): StationSuggestion[] {
  const out: StationSuggestion[] = []
  // Only a run that went the distance says anything about next time.
  if (!run || run.ended === 'stopped') return out
  run.stations.forEach(s => {
    const rows = (entries?.[s.idx]?.sets ?? []).filter(x => !isWarmupRow(x) && x.done)
    if (!rows.length) return
    if (s.mode === 'reps' && !(s.w > 0) && s.reps > 0 && rows.every(x => (Number(x.r) || 0) >= s.reps))
      out.push({ idx: s.idx, id: s.id, field: 'reps', from: s.reps, to: s.reps + 1 })
    else if (
      s.mode === 'time' &&
      s.sec > 0 &&
      ['circuit', 'amrap'].includes(run.cfg.mode) &&
      rows.every(x => (Number(x.sec) || 0) >= s.sec)
    )
      out.push({ idx: s.idx, id: s.id, field: 'sec', from: s.sec, to: s.sec + 5 })
  })
  return out
}

/* ---------- the phone asleep ---------- */

/**
 * The boundaries the phone rings while the page sleeps (lib/rest-alert.js cues): the end of the
 * current fixed step at `at`, then the next fixed ones, as `{ at, title, cues: [{ dt, title }] }`.
 * Stops at an open step (a reps station of a circuit), where only a tap moves on. AMRAP with an
 * open station: just the cap. null when nothing is fixed. `words` names the steps (i18n lives
 * in the caller): { work(name, step), rest(name, step), end() }.
 */
export interface LockCues {
  at: number
  title: string
  cues: { dt: number; title: string }[]
}
export function lockCues(
  run: Run | null | undefined,
  words: { work: (name: string, step: Step) => string; rest: (name: string, step: Step) => string; end: () => string },
  nameOf: (id: string | undefined) => string,
  max: number = 16
): LockCues | null {
  if (!run || run.ended || run.paused != null) return null
  const end = stepEndsAt(run)
  if (end == null) return run.capEndsAt ? { at: run.capEndsAt, title: words.end(), cues: [] } : null
  if (run.capEndsAt && run.capEndsAt <= end) return { at: run.capEndsAt, title: words.end(), cues: [] }
  const titleFor = (i: number): string => {
    const s = stepAt(run.cfg, run.stations, i)
    if (!s) return words.end()
    const nm = nameOf(run.stations[s.m]?.id)
    return s.k === 'work' ? words.work(nm, s) : words.rest(nm, s)
  }
  const cues: LockCues['cues'] = []
  let t = end,
    i = run.i + 1
  while (cues.length < max) {
    const s = stepAt(run.cfg, run.stations, i)
    if (s?.sec == null) break
    const next = t + s.sec * 1000
    if (run.capEndsAt && next >= run.capEndsAt) {
      cues.push({ dt: run.capEndsAt - end, title: words.end() })
      break
    }
    i += 1
    cues.push({ dt: next - end, title: titleFor(i) })
    t = next
    if (!stepAt(run.cfg, run.stations, i)) break
  }
  return { at: end, title: titleFor(run.i + 1), cues }
}

/**
 * The run's clock for the Lock Screen, the watch and the phone's notification, which know a rest
 * and a hold: `{ kind: 'rest' | 'hold', endsAt, total, left, paused }`, or null (no run, or an open
 * station with nothing to count down). Get ready and rests are a rest; a timed work step (an
 * interval, a timed station) a hold; an open AMRAP station counts down the cap.
 */
export interface CircuitClock {
  kind: 'rest' | 'hold'
  endsAt: number
  total: number | null
  left: number
  paused: boolean
}
export function circuitClock(run: Run | null | undefined, now: number = Date.now()): CircuitClock | null {
  if (!run || run.ended) return null
  const step = runStep(run)
  if (!step) return null
  let end = stepEndsAt(run),
    total = step.sec
  if (end == null && run.capEndsAt) {
    end = run.capEndsAt
    total = run.cfg.mode === 'amrap' ? run.cfg.cap : null
  }
  if (end == null) return null
  const restLike = step.k !== 'work' || (step.emom && run.split)
  const paused = run.paused != null
  return {
    kind: restLike ? 'rest' : 'hold',
    endsAt: end,
    total,
    left: Math.max(1, Math.ceil((end - (run.paused ?? now)) / 1000)),
    paused
  }
}
