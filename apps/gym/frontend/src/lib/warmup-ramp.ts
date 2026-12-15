// Warm-ups that build themselves (#156) and warm-ups you keep in a routine (#525).
//
// Three places decide an exercise's warm-up block, the most specific first:
//
//   cfg.warmup        the routine slot's own choice: 'auto' (the generator below), 'own' (the
//                     rows in cfg.warmupRows), 'last' (the warm-ups you logged last time,
//                     session-start.ts) or 'none'. Written only when chosen.
//   cfg.warmupSets    the older "number of ramp sets" (history.ts buildSets halves the gap per
//                     set). A slot that has one keeps it exactly as before.
//   S.warmupAuto      Settings → Workout: 'off' (the default, nothing changes), 'compounds' or
//                     'all'. What every slot without a choice of its own follows.
//   S.warmupRamp      Settings → Workout → Your warm-up ramp (#1423): rows like a slot's own,
//                     used wherever Auto would build the block, and the start of "My own".
//                     Absent means the built-in ramp below.
//
// A row of your own is the bare bar, a percent of the work weight, or a weight you picked (#164).
// A picked weight opens every workout exactly as it is: not rounded, not left out next to a light
// work weight, and not moved when the work weight changes. Only a slot's own rows hold one: the
// ramp in Settings is for every exercise, and 60 kg is no warm-up for all of them.
//
// The generator ramps by load, the way a coach would write it on a whiteboard: a heavy squat gets
// the bar for ten and three climbing sets, a medium press two, a light curl one, a 6 kg raise
// none, and a pull-up none until you hang weight on it. Every rung is rounded DOWN to something
// the active gym can actually load (its plates, its dumbbells, the machine's stack, else the
// exercise's step: plates.js dropGrid), never under the bar and never as heavy as the work set.
//
// A generated row remembers the rung it came from (`wp` percent, `wb` the bare bar), so when the
// work weight moves the open rungs move with it (history.ts rerampWarmups) and a block saved as
// your own scales with your progress instead of freezing at the day you saved it.
import { isOn } from './modules.ts'
import { modeOf, isBw, isPerSide } from './history.ts'
import { isWarmupRow, makeSideSet } from './workout-model.ts'
import { exerciseOf, isAssisted } from './exercises.ts'
import { isMainLift } from './lift-kind.ts'
import { rungWeight, type Grid as SnapGrid } from './warmup-snap.ts'
import { isoRun } from './bidi.ts'
import { fmtNum } from './format.ts'
import type { ExCfg, SetRow, State } from '../types/model.ts'

export const WARMUP_AUTO = ['off', 'compounds', 'all'] as const
export const WARMUP_MODES = ['auto', 'own', 'last', 'none'] as const
export type WarmupAuto = (typeof WARMUP_AUTO)[number]
export type WarmupMode = (typeof WARMUP_MODES)[number]
/** A row of a warm-up block: the bare bar (`wb`), a percent of the work weight (`wp`) or a weight (`w`), × reps. */
export type OwnRow = Rung | FixedRow
export type FixedRow = { w: number; r: number; wb?: undefined; wp?: undefined }
/** A slot's plan as warm-ups read it. */
type WarmCfg = ExCfg & { warmup?: unknown; warmupRows?: unknown }
type Maybe<T> = T | null | undefined
export type WarmupSource =
  | { kind: 'auto' }
  | { kind: 'own'; rows: OwnRow[]; ramp?: boolean }
  | { kind: 'last' }
  | { kind: 'count' }
  | { kind: 'none' }
/** The most rows a block of your own may hold, the same ceiling as the ramp-set stepper. */
export const MAX_OWN_WARMUPS = 5
export const OWN_PCT_MIN = 5
export const OWN_PCT_MAX = 95
export const OWN_REPS_MAX = 30

const LB_KG = 0.45359237

/** Settings → Workout → Warm-ups, read safely: anything unknown is off. */
// Without the Plates area (lib/modules.ts) there are no generated warm-ups (the planned ones stay).
export const warmupAutoOf = (S: Maybe<State>): WarmupAuto =>
  !isOn(S, 'plates') ? 'off' : S?.warmupAuto === 'compounds' || S?.warmupAuto === 'all' ? S.warmupAuto : 'off'

/** The slot's own choice, or null when it follows the setting. */
export const warmupModeOf = (cfg: Maybe<WarmCfg>): WarmupMode | null => {
  const m = cfg?.warmup
  return m === 'auto' || m === 'own' || m === 'last' || m === 'none' ? m : null
}

const clampInt = (v: unknown, lo: number, hi: number): number | null => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null
}

/** One saved row, cleaned: `{ wb: true, r }` for the bare bar, else `{ w, r }` or `{ wp, r }`. Null for junk. */
export function cleanOwnRow(value: unknown): OwnRow | null {
  if (!value || typeof value !== 'object') return null
  const row = value as { r?: unknown; wb?: unknown; wp?: unknown; w?: unknown }
  const r = clampInt(row.r, 1, OWN_REPS_MAX)
  if (r == null) return null
  if (row.wb === true) return { wb: true, r }
  if (row.w != null) {
    const w = Number(row.w)
    return Number.isFinite(w) && w >= 0 ? { w, r } : null
  }
  const wp = Number(row.wp)
  if (!Number.isFinite(wp)) return null
  // 0 is the body alone on a weighted bodyweight lift; anything else sits in the usual range.
  if (wp === 0) return { wp: 0, r }
  const pct = Math.min(OWN_PCT_MAX, Math.max(OWN_PCT_MIN, Math.round(wp)))
  return { wp: pct, r }
}

/** A slot's saved block, cleaned and in order. */
export const ownRowsOf = (cfg: Maybe<{ warmupRows?: unknown }>): OwnRow[] =>
  (Array.isArray(cfg?.warmupRows) ? (cfg.warmupRows as unknown[]) : [])
    .map(cleanOwnRow)
    .filter((r): r is OwnRow => !!r)
    .slice(0, MAX_OWN_WARMUPS)

export const isFixedRow = (row: OwnRow): row is FixedRow => row.w !== undefined
/** Whether a slot's own block holds weights you picked, rather than shares of the work weight. */
export const hasFixedRows = (cfg: Maybe<{ warmupRows?: unknown }>): boolean => ownRowsOf(cfg).some(isFixedRow)

/** Your own ramp from Settings (#1423), cleaned; [] for the built-in one. Never a weight (see the top). */
export const rampOf = (S: Maybe<State>): Rung[] =>
  ownRowsOf({ warmupRows: S?.warmupRamp }).filter((r): r is Rung => !isFixedRow(r))

// Auto, with your ramp in place of the built-in one when you set one. An assistance machine keeps
// the built-in answer (none): a share of the help is not a lighter set.
const autoSource = (S: Maybe<State>, cfg: Maybe<WarmCfg>): WarmupSource => {
  const rows = rampOf(S)
  return rows.length && !isAssisted(cfg) ? { kind: 'own', rows, ramp: true } : { kind: 'auto' }
}

/**
 * Where an exercise's warm-ups come from: `{ kind: 'auto' | 'own' | 'last' | 'count' | 'none', rows? }`.
 * 'count' is the older ramp-set number (history.ts buildSets builds it as it always has).
 * Cardio, rest-pause (it builds its own warm-up row) and a timed hold have no generated block.
 */
export function warmupSource(S: Maybe<State>, cfg: Maybe<WarmCfg>): WarmupSource {
  const mode = modeOf(cfg)
  if (mode === 'cardio' || cfg?.intensifier?.type === 'restpause') return { kind: 'none' }
  const own = warmupModeOf(cfg)
  if (own === 'none') return { kind: 'none' }
  if (own === 'own') {
    const rows = ownRowsOf(cfg)
    return rows.length ? { kind: 'own', rows } : { kind: 'none' }
  }
  if (own === 'last') return { kind: 'last' }
  if (own === 'auto') return mode === 'reps' ? autoSource(S, cfg) : { kind: 'none' }
  if ((Math.round(Number(cfg?.warmupSets)) || 0) > 0) return { kind: 'count' }
  if (mode !== 'reps') return { kind: 'none' }
  const setting = warmupAutoOf(S)
  if (setting === 'all' || (setting === 'compounds' && isMainLift(S, cfg))) return autoSource(S, cfg)
  return { kind: 'none' }
}

/**
 * The generator's rungs for a work weight: `[{ wp | wb, r }]`, lightest first, before rounding.
 * `kg` is the work weight in kilograms (the thresholds are a lifter's, not a unit's), `bar` the
 * bar's weight in the same unit as the work weight (0 without one).
 *
 *   compound, 60 kg and up     bar × 10, 40% × 5, 60% × 3, 80% × 1   (no bar: 40% × 8, 60% × 4, 80% × 1)
 *   compound, 30 to 60 kg      bar × 10, 70% × 3                       (no bar: 50% × 8, 75% × 3)
 *   compound, under 30 kg      bar × 10, or 50% × 8
 *   isolation, 40 kg and up    50% × 10, 75% × 4
 *   isolation, 10 to 40 kg     50% × 10
 *   isolation, under 10 kg     nothing
 *   weighted bodyweight        the body alone × 5, then 60% × 3 from 10 kg added
 *   bodyweight, assisted, 0    nothing
 */
/** A generator rung, before rounding: the bare bar, or a percent of the work weight. */
export type Rung =
  | { wb: true; r: number; wp?: undefined; w?: undefined }
  | { wp: number; r: number; wb?: undefined; w?: undefined }
export function autoRungs({
  work,
  kg,
  bar = 0,
  compound = false,
  bw = false,
  assisted = false
}: {
  work: number
  kg: number
  bar?: number
  compound?: boolean
  bw?: boolean
  assisted?: boolean
}): Rung[] {
  if (!(work > 0) || assisted) return []
  if (bw)
    return kg >= 10
      ? [
          { wp: 0, r: 5 },
          { wp: 60, r: 3 }
        ]
      : [{ wp: 0, r: 5 }]
  const hasBar = bar > 0 && bar < work
  if (compound) {
    if (kg >= 60)
      return hasBar
        ? [
            { wb: true, r: 10 },
            { wp: 40, r: 5 },
            { wp: 60, r: 3 },
            { wp: 80, r: 1 }
          ]
        : [
            { wp: 40, r: 8 },
            { wp: 60, r: 4 },
            { wp: 80, r: 1 }
          ]
    if (kg >= 30)
      return hasBar
        ? [
            { wb: true, r: 10 },
            { wp: 70, r: 3 }
          ]
        : [
            { wp: 50, r: 8 },
            { wp: 75, r: 3 }
          ]
    return hasBar ? [{ wb: true, r: 10 }] : [{ wp: 50, r: 8 }]
  }
  if (kg >= 40)
    return [
      { wp: 50, r: 10 },
      { wp: 75, r: 4 }
    ]
  if (kg >= 10) return [{ wp: 50, r: 10 }]
  return []
}

/**
 * The rungs turned into set rows on real weights, for a work weight of `work`. A rung that rounds
 * onto the one before it, or up to the work weight, is left out: two identical warm-ups are one
 * warm-up, and a warm-up at the work weight is a work set. A weight you picked is yours: it stays,
 * marked `edited` like one typed in the workout, so no re-ramp moves it. A per-side lift gets L/R rows with the
 * rung's reps on each side. `grid` and `floor` as warmup-snap.ts reads them.
 */
export function rungRows(
  rungs: readonly OwnRow[],
  { work, grid, floor = 0, perSide = false }: { work: number; grid: SnapGrid; floor?: number; perSide?: boolean }
): SetRow[] {
  const out: SetRow[] = []
  let last = -1
  for (const rung of rungs) {
    if (isFixedRow(rung)) {
      const row: SetRow = { w: rung.w, r: rung.r, done: false, phase: 'warmup', warmup: true, edited: true }
      out.push(perSide ? makeSideSet({ ...row, r: rung.r * 2 }) : row)
      last = rung.w
      continue
    }
    const w = rungWeight(rung, work, grid, floor)
    const body = rung.wp === 0 && !rung.wb
    if (!body && (!(w > 0) || w >= work)) continue
    if (w <= last) continue
    last = w
    const row: SetRow = {
      w,
      r: rung.r,
      done: false,
      phase: 'warmup',
      warmup: true,
      ...(rung.wb ? { wb: true } : { wp: rung.wp })
    }
    out.push(perSide ? makeSideSet({ ...row, r: rung.r * 2 }) : row)
  }
  return out
}

/** The first work row's load: the heavier side on a per-side row. */
export const workLoadOf = (rows: Maybe<readonly SetRow[]>): number => {
  const row = (rows || []).find(r => !isWarmupRow(r))
  return row ? Number(row.w) || 0 : 0
}

/**
 * The generated (or saved) warm-up block for one exercise, ready to put in front of its work rows,
 * or null when the source is 'count' or 'none' (history.ts builds those as before). `unit` is the
 * unit the rows are in; `grid` and `floor` the active gym's loading (plates.js dropGrid, barFloor).
 */
/** The active gym's loading, as warmupBlock reads it. */
export interface BlockOpts {
  grid?: SnapGrid
  floor?: number
  unit?: string
}
export function warmupBlock(
  S: Maybe<State>,
  cfg: Maybe<WarmCfg>,
  rows: Maybe<readonly SetRow[]>,
  { grid, floor = 0, unit = 'kg' }: BlockOpts = {}
): SetRow[] | null {
  const source = warmupSource(S, cfg)
  if (source.kind !== 'auto' && source.kind !== 'own') return null
  const work = workLoadOf(rows)
  const perSide = isPerSide(cfg)
  // Without a work weight there is nothing to take a share of; a weight you picked needs none. It
  // is a weight for reps, so a hold or a carry the slot was switched to since opens without it.
  if (source.kind === 'own') {
    const reps = modeOf(cfg) === 'reps'
    const own = source.rows.filter(r => (isFixedRow(r) ? reps : work > 0))
    return rungRows(own, { work, grid, floor, perSide })
  }
  if (!(work > 0)) return []
  const kg = unit === 'lb' ? work * LB_KG : work
  // A dip belt or a vest ("weighted" equipment) adds load to the body, so it warms up like a
  // loaded bodyweight lift: the body alone first.
  const bw = isBw(cfg) || exerciseOf(cfg?.id)?.eq === 'weighted'
  const rungs = autoRungs({ work, kg, bar: floor, compound: isMainLift(S, cfg), bw, assisted: isAssisted(cfg) })
  return rungRows(rungs, { work, grid, floor, perSide })
}

/**
 * `rows` with the warm-up block a generated or saved source asks for in front of the work rows,
 * replacing whatever warm-ups they had. Unchanged for every other source.
 */
export function withWarmupBlock(S: Maybe<State>, cfg: Maybe<WarmCfg>, rows: SetRow[], opts?: BlockOpts): SetRow[] {
  const block = warmupBlock(S, cfg, rows, opts)
  if (block == null) return rows
  return [...block, ...rows.filter(r => !isWarmupRow(r))]
}

/**
 * Today's warm-up rows as a block of your own: each row as a percent of the first work weight
 * (the bare bar stays the bar), so it scales when the work weight climbs. Null with nothing to
 * keep: no warm-ups, or no work weight to measure them against. `fixed` keeps the weights
 * themselves, every row of them, for a block that holds weights you picked.
 */
export function ownRowsFromSession(
  rows: Maybe<readonly SetRow[]>,
  floor: number = 0,
  { fixed = false }: { fixed?: boolean } = {}
): OwnRow[] | null {
  const work = workLoadOf(rows)
  const warm = (rows || []).filter(isWarmupRow)
  if (!(fixed || work > 0) || !warm.length) return null
  const out = warm
    .slice(0, MAX_OWN_WARMUPS)
    .map(row => {
      const r = isSideSetRow(row)
        ? Math.max(Number(row.sides.L?.r) || 0, Number(row.sides.R?.r) || 0)
        : Number(row.r) || 0
      const w = Number(row.w) || 0
      if (fixed) return cleanOwnRow({ w, r })
      if (floor > 0 && Math.abs(w - floor) < 1e-6) return cleanOwnRow({ wb: true, r })
      return cleanOwnRow({ wp: Math.round((w / work) * 100), r })
    })
    .filter((r): r is OwnRow => !!r)
  return out.length ? out : null
}
const isSideSetRow = (row: SetRow): row is SetRow & { sides: { L?: SetRow; R?: SetRow } } =>
  !!row?.sides && typeof row.sides === 'object'

/**
 * Two saved blocks hold the same rows. A weight may differ by what a trip through the exercise's
 * own unit costs (lib/ex-unit.ts): 20 kg shown as 44.092 lb comes back as 19.9998.
 */
export const sameOwnRows = (a: Maybe<readonly unknown[]>, b: Maybe<readonly unknown[]>): boolean => {
  const [x, y] = [a ?? [], b ?? []].map(rows => rows.map(cleanOwnRow))
  if (x?.length !== y?.length) return false
  return (x ?? []).every((p, i) => {
    const q = y?.[i]
    if (!p || !q) return p === q
    if (isFixedRow(p) && isFixedRow(q)) return p.r === q.r && Math.abs(p.w - q.w) < 0.005
    return JSON.stringify(p) === JSON.stringify(q)
  })
}

/** A block as one short line: "Bar × 10 · 40% × 5 · 60% × 3", or "20 × 10 · 60 × 5" for picked weights. `bar` is the translated word. */
export const ownRowsLine = (rows: Maybe<readonly OwnRow[]>, bar: string = 'Bar'): string =>
  (rows || [])
    .map(r => isoRun((r.wb ? bar : isFixedRow(r) ? fmtNum(r.w) : r.wp === 0 ? '0' : r.wp + '%') + ' × ' + r.r))
    .join(' · ')
