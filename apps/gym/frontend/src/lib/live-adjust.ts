// The live widget's − and + buttons (lib/live-layout.ts ACTIONS wDown/wUp, rDown/rUp, effort):
// what each steps through for the set shown, worked out here with the workout screen's own rules
// (the exercise's weight step or the profile's, the bells you own, reps in twos on a per-side
// exercise, the effort scale of the profile). A surface away from the page (the Lock Screen,
// Android's notification) only walks along these lists, so it never needs plates or units.
//
//   { w: { v, t, i }, r: { v, t, i }, e: { v, t, i } }   v the stored values, t as shown, i the set's
//
// For effort, -1 stands for "not rated" (the lists are numbers only, for Swift and Java).
import { fmtNum, cleanNum } from './format.ts'
import { modeOf, repStep, EFFORT, effortOf } from './history.ts'
import { weightIncrement, stepWeight } from './progression.ts'
import { ownedWeightsFor, stepOwned } from './dumbbells.ts'
import { shownWeight, exUnitOf } from './ex-unit.ts'
import { isSideSet, syncSideAggregate } from './workout-model.ts'
import type { ExCfg, SetRow, State, Workout } from '../types/model.ts'

/** A list − and + walk: the stored values, as shown, and where the set sits in them. */
export interface Ladder {
  v: number[]
  t: string[]
  i: number
}
export type AdjustField = 'w' | 'r' | 'e'
export type Adjust = Partial<Record<AdjustField, Ladder>>

export const LADDER = 12
// The Lock Screen gets fewer steps either side: its update has to fit in 4 KB.
export const LIVE_STEPS = 4
export const NO_EFFORT = -1

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** The weights − and + walk through from `w`, lightest first, and where `w` sits in them. */
export function weightLadder(S: State, cfg: ExCfg, w: unknown, n: number = LADDER): { v: number[]; i: number } {
  const owned = ownedWeightsFor(S, cfg)
  const step = weightIncrement(cfg, S.unit)
  const tap = (v: number, dir: number): number => {
    const c = cleanNum(v, step)
    return owned ? stepOwned(owned, c, dir) : stepWeight(c, step, dir)
  }
  const start = Math.max(0, num(Number(w)) || 0)
  const down: number[] = [],
    up: number[] = []
  let v = start
  for (let i = 0; i < n; i++) {
    const x = tap(v, -1)
    if (!(x < v)) break
    down.unshift(x)
    v = x
  }
  v = start
  for (let i = 0; i < n; i++) {
    const x = tap(v, 1)
    if (!(x > v)) break
    up.push(x)
    v = x
  }
  return { v: [...down, start, ...up], i: down.length }
}

// The set's own numbers: a per-side row by its first open side, as the workout screen shows it.
const rowOf = (s: SetRow): SetRow => (isSideSet(s) ? (!s.sides.L.done ? s.sides.L : s.sides.R) : s)

/** The effort scale `− +` walks on this profile, or null with effort off. */
export function effortLadder(S: State, cur: unknown): (Ladder & { f: string }) | null {
  const kind = effortOf(S)
  if (kind === 'none') return null
  const sc = EFFORT[kind]
  const vals = []
  for (let x = kind === 'rpe' ? 6 : 0; x <= (kind === 'rpe' ? 10 : 5); x++) vals.push(x)
  const v = [NO_EFFORT, ...vals]
  const c = num(cur)
  const at = c == null ? 0 : Math.max(0, v.indexOf(Math.round(c)))
  return { v, t: v.map(x => (x === NO_EFFORT ? sc.hd + ' –' : `${sc.hd} ${fmtNum(x)}`)), i: at, f: sc.f }
}

/**
 * The lists for set `setIdx` of entry `entryIdx`, only the `fields` asked for ('w', 'r', 'e');
 * `steps` how many either side. A cardio set gets none, a hold no reps or weight.
 */
export function adjustFor(
  S: State,
  A: Pick<Workout, 'entries'> | null | undefined,
  entryIdx: number,
  setIdx: number,
  fields: readonly string[] | null | undefined,
  steps: number = LIVE_STEPS
): Adjust {
  const e = A?.entries?.[entryIdx]
  const s = e?.sets?.[setIdx]
  const out: Adjust = {}
  if (!e || !s || !Array.isArray(fields) || !fields.length) return out
  const cfg: ExCfg = { ...(e.target || {}), id: e.id }
  let mode: string = 'reps'
  try {
    mode = modeOf(cfg)
  } catch {
    mode = 'reps'
  }
  if (mode === 'cardio') return out
  const row = rowOf(s)
  const unit = exUnitOf(S, e.id)
  try {
    if (fields.includes('w') && mode === 'reps') {
      const lad = weightLadder(S, cfg, row.w, steps)
      out.w = { v: lad.v, t: lad.v.map(x => `${fmtNum(shownWeight(S, e.id, x))} ${unit}`), i: lad.i }
    }
    if (fields.includes('r') && mode === 'reps') {
      const step = repStep(cfg)
      const r = Math.max(0, Math.round(num(Number(row.r)) ?? num(Number(cfg.reps)) ?? 0))
      const v: number[] = []
      for (let x = r - steps * step; x <= r + steps * step; x += step) if (x >= 0) v.push(x)
      out.r = { v, t: v.map(x => fmtNum(x)), i: v.indexOf(r) }
    }
    if (fields.includes('e')) {
      const lad = effortLadder(S, s.rir ?? s.rpe ?? null)
      if (lad) out.e = { v: lad.v, t: lad.t, i: lad.i }
    }
  } catch {
    /* a list that cannot be worked out is left out: its buttons do not show */
  }
  return out
}

/** One step of field `f` from the set's value: the value after it, or null at the end of the list. */
export function stepped(adj: Adjust | null | undefined, f: AdjustField, dir: number): number | null {
  const a = adj && adj[f]
  if (!a || !Array.isArray(a.v) || !a.v.length) return null
  if (f === 'e') return a.v[(a.i + (dir > 0 ? 1 : a.v.length - 1)) % a.v.length] ?? null
  const j = a.i + (dir > 0 ? 1 : -1)
  return j >= 0 && j < a.v.length ? (a.v[j] ?? null) : null
}

// The numbers the widget logged, onto a set row (each side of a per-side one: half the reps each).
export function withNumbers(
  row: SetRow,
  { w, r, sec }: { w?: number | null; r?: number | null; sec?: number | null }
): SetRow {
  if (isSideSet(row)) {
    const side = (x: SetRow, half: number | null): SetRow => ({
      ...x,
      ...(w != null ? { w } : {}),
      ...(r != null ? { r: half } : {})
    })
    const L = r != null ? Math.ceil(r / 2) : null,
      R = r != null ? Math.floor(r / 2) : null
    return syncSideAggregate({ ...row, sides: { L: side(row.sides.L, L), R: side(row.sides.R, R) } })
  }
  return { ...row, ...(w != null ? { w } : {}), ...(r != null ? { r } : {}), ...(sec != null ? { sec } : {}) }
}
