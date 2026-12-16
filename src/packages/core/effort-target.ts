// The effort an exercise aims for (`cfg.rpeTarget`, RPE 6 to 10) and the lighter sets after its
// top set (`cfg.backoffSets`), which is where that effort is felt first (issue #301).
//
// Back-off sets with their own count: "1 × 4–6, then 2 × 8 at 15% less". `cfg.sets` counts the top
// sets only. The back-off rows are added after them when a session is built, each flagged
// `backoff`, their weight taken from the top set every time, so a raise carries them along. They
// are work like any other set (volume, records, muscles) but have no say in the next weight:
// progression.ts readSession reads past them. The older `cfg.backoff` (backoff.ts), where every
// set is one step lighter than the last, is the other way to do it; a plan has one or neither.
//
// A set that felt harder than the target makes the open sets after it lighter (easeToRpe). It
// uses the app's own 1RM formula (Epley) with the reps left in reserve added to the reps done, so
// a point of RPE is about 3% of the weight. It only ever goes down from what was planned: a set
// that felt easy earns its weight next time (progression.ts), not in the middle of this session.
import { isWarmupRow, isSideSet, nextDropWeight, syncSideAggregate, WEIGHT_ORIGIN_MANUAL } from './workout-model.ts'
import type { DropGrid } from './workout-model.ts'
import { isAssisted, isBodyweightEq } from './exercises.ts'
import type { BackoffSets, ExCfg, SetRow } from './model.ts'

type Maybe<T> = T | null | undefined
type Side = 'L' | 'R'

export const RPE_TARGET_MIN = 6
export const RPE_TARGET_MAX = 10
export const MAX_BACKOFF_SETS = 6
/** What turning back-off sets on starts with. */
export const BACKOFF_DEFAULT: BackoffSets = { sets: 2, pct: 15, reps: 8 }

// Straight rep sets with a load to change: not a pyramid (it owns each set) or a rest-pause (one
// set), and not an assistance machine, where less weight is harder.
const loadedSets = (cfg: Maybe<ExCfg>): cfg is ExCfg =>
  !!cfg &&
  (cfg.mode || 'reps') === 'reps' &&
  !(Array.isArray(cfg.pyramid) && cfg.pyramid.length) &&
  cfg.intensifier?.type !== 'restpause' &&
  !isAssisted(cfg)

const whole = (v: unknown, lo: number, hi: number, or: number): number =>
  Math.min(hi, Math.max(lo, Math.round(Number(v)) || or))

/** The plan's back-off sets, held to their limits, or null when it has none. */
export function backoffSetsOf(cfg: Maybe<ExCfg>): BackoffSets | null {
  const b = loadedSets(cfg) ? cfg.backoffSets : null
  if (!cfg || !b || typeof b !== 'object' || !(b.sets > 0)) return null
  if (cfg.bodyweight ?? (cfg.id != null && isBodyweightEq(cfg.id))) return null
  const stride = cfg.side ? 2 : 1
  return {
    sets: whole(b.sets, 1, MAX_BACKOFF_SETS, BACKOFF_DEFAULT.sets),
    pct: whole(b.pct, 5, 50, BACKOFF_DEFAULT.pct),
    reps: Math.ceil(whole(b.reps, 1, 100, BACKOFF_DEFAULT.reps) / stride) * stride
  }
}

/** Every set the plan asks for, back-off sets included. */
export const plannedSetsOf = (cfg: Maybe<ExCfg>): number =>
  Math.max(1, Number(cfg?.sets) || 1) + (backoffSetsOf(cfg)?.sets ?? 0)

/** The effort the plan aims for, or null. */
export function rpeTargetOf(cfg: Maybe<ExCfg>): number | null {
  const v = Number(loadedSets(cfg) ? cfg.rpeTarget : null)
  return v >= RPE_TARGET_MIN && v <= RPE_TARGET_MAX ? v : null
}

/** The effort logged on a set as RPE, whichever scale it was logged in; null without one. */
export function rpeOf(row: Maybe<SetRow>): number | null {
  if (row?.rpe != null) return row.rpe
  return row?.rir != null ? 10 - row.rir : null
}

/** How far over the target an effort has to be to count, so a rounding never does. */
export const overTarget = (rpe: Maybe<number>, target: Maybe<number>): boolean =>
  rpe != null && target != null && rpe - target >= 0.5

/** A back-off set's weight below a top set of `top`, on a weight you can load. */
export function backoffSetWeight(top: unknown, pct: number, grid?: DropGrid, floor = 0): number {
  const t = Number(top) || 0
  return t > 0 ? Math.max(Math.min(t, floor), nextDropWeight(t, pct, grid)) : 0
}

const topRow = (rows: readonly SetRow[]): SetRow | undefined => rows.find(r => !isWarmupRow(r) && !r.backoff)

const withBackoffWeights = (row: SetRow, top: SetRow, at: (w: unknown) => number): SetRow => {
  if (!isSideSet(row)) {
    if (row.done || row.weightOrigin === WEIGHT_ORIGIN_MANUAL) return row
    const { rpeFrom: _from, ...rest } = row
    return { ...rest, w: at(top.w) }
  }
  const side = (k: Side): SetRow => {
    const s = row.sides[k]
    return s.done || s.weightOrigin === WEIGHT_ORIGIN_MANUAL
      ? s
      : { ...s, w: at(isSideSet(top) ? top.sides[k].w : top.w) }
  }
  return syncSideAggregate({ ...row, sides: { L: side('L'), R: side('R') } })
}

/** The rows with the plan's back-off sets after them. `toRow` makes a per-side row of one. */
export function withBackoffSets(
  rows: SetRow[],
  cfg: Maybe<ExCfg>,
  { grid, floor = 0, toRow = r => r }: { grid?: DropGrid; floor?: number; toRow?: (row: SetRow) => SetRow } = {}
): SetRow[] {
  const plan = backoffSetsOf(cfg)
  const top = topRow(rows)
  if (!plan || !top) return rows
  const at = (w: unknown) => backoffSetWeight(w, plan.pct, grid, floor)
  return [
    ...rows,
    ...Array.from({ length: plan.sets }, () =>
      withBackoffWeights({ ...toRow({ w: at(top.w), r: plan.reps, done: false }), backoff: true }, top, at)
    )
  ]
}

/** The open back-off sets moved along after the top set's weight was changed. */
export function followTopSet(rows: SetRow[], cfg: Maybe<ExCfg>, grid?: DropGrid, floor = 0): SetRow[] {
  const plan = backoffSetsOf(cfg)
  const top = topRow(rows)
  if (!plan || !top) return rows
  const at = (w: unknown) => backoffSetWeight(w, plan.pct, grid, floor)
  return rows.map(r => (r.backoff && !isWarmupRow(r) ? withBackoffWeights(r, top, at) : r))
}

const snap = (w: number, grid: DropGrid): number => {
  if (typeof grid === 'function') {
    const v = grid(w)
    return Number.isFinite(v) && v > 0 ? v : w
  }
  const step = Number(grid) > 0 ? Number(grid) : 0.5
  return Math.round(Math.round(w / step) * step * 1000) / 1000
}

// What a set says the sets after it should weigh, as a share of their planned weight: 1 when it
// was on target, easier, or not rated. Back-off sets and a last set meant to go to failure are
// supposed to be hard, and a per-side set has no one answer, so none of them is judged.
function shareOf(row: SetRow, target: number): number {
  const rpe = rpeOf(row)
  const reps = Number(row.r) || 0
  const w = Number(row.w) || 0
  if (
    rpe == null ||
    !overTarget(rpe, target) ||
    row.backoff ||
    row.failure ||
    isSideSet(row) ||
    !(reps > 0) ||
    !(w > 0)
  )
    return 1
  const planned = Number(row.rpeFrom) || w
  return ((1 + (reps + 10 - rpe) / 30) / (1 + (reps + 10 - target) / 30)) * (w / planned)
}

/**
 * The open sets after one that felt harder than the plan's target, made lighter to match.
 *
 * Run after every change to a set's effort, reps or weight: it starts from each row's planned
 * weight (kept in `rpeFrom` while the row is lighter), so rating a set again or clearing the
 * rating gives the same answer as rating it right the first time. Left alone: a logged or rated
 * set, a weight set by hand, warm-ups and per-side rows.
 */
export function easeToRpe(rows: SetRow[], cfg: Maybe<ExCfg>, grid?: DropGrid, floor = 0): SetRow[] {
  const target = rpeTargetOf(cfg)
  if (target == null) return rows
  const top = topRow(rows)
  const topPlanned = top ? Number(top.rpeFrom) || Number(top.w) || 0 : 0
  const pct = backoffSetsOf(cfg)?.pct ?? 0
  let share = 1
  return rows.map(row => {
    if (isWarmupRow(row) || isSideSet(row)) return row
    const before = share
    share = Math.min(share, shareOf(row, target))
    if (row.done || rpeOf(row) != null || row.weightOrigin === WEIGHT_ORIGIN_MANUAL) return row
    const { rpeFrom, ...rest } = row
    const planned = Number(rpeFrom) || Number(row.w) || 0
    if (!(planned > 0)) return row
    // A back-off set still hanging off the top set is worked out from that set's own new weight,
    // not from a weight that was already rounded once.
    const follows = !!row.backoff && pct > 0 && planned === backoffSetWeight(topPlanned, pct, grid, floor)
    const exact = follows ? topPlanned * (1 - pct / 100) : planned
    const w = before < 1 ? Math.max(Math.min(planned, floor), snap(exact * before, grid)) : planned
    if (w < planned) return { ...row, w, rpeFrom: planned }
    return rpeFrom == null ? row : { ...rest, w: planned }
  })
}

/** What easeToRpe changed, for the line that says so; null when nothing open is lighter. */
export function easedSets(
  rows: readonly SetRow[],
  cfg: Maybe<ExCfg>
): { rpe: number; target: number; from: number; to: number } | null {
  const target = rpeTargetOf(cfg)
  const next = rows.findIndex(r => !r.done && r.rpeFrom != null)
  if (target == null || next < 0) return null
  const judge = rows
    .slice(0, next)
    .reverse()
    .find(r => !isWarmupRow(r) && shareOf(r, target) < 1)
  const row = rows[next]
  const rpe = rpeOf(judge)
  return row && rpe != null ? { rpe, target, from: Number(row.rpeFrom), to: Number(row.w) || 0 } : null
}

/** Undo: the open sets back at their planned weight, and kept there. */
export const keepPlannedWeights = (rows: readonly SetRow[]): SetRow[] =>
  rows.map(row => {
    if (row.done || row.rpeFrom == null) return row
    const { rpeFrom, ...rest } = row
    return { ...rest, w: rpeFrom, weightOrigin: WEIGHT_ORIGIN_MANUAL }
  })
