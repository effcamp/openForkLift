// A likely typo caught at the tick: 300 typed for 30, or 8 for 80. The weight or reps you tick
// becomes last time's numbers, the progression's next target and possibly a PR, so a slip of one
// digit is worth one question before it is logged. Pure: the workout screen asks, these decide.
import type { SetRow } from '@forklift/core/model'
import { isWarmupRow, isSideSet, type Side } from '@forklift/core/workout-model'

// A per-side set is two rows of numbers, one per side; a timed row has no weight or reps to slip.
const rowsOf = (s: unknown): unknown[] => (isSideSet(s) ? [s.sides.L, s.sides.R].filter(Boolean) : [s])
const numOf = (x: unknown, k: 'w' | 'r'): number => Number((x as Partial<SetRow> | null | undefined)?.[k]) || 0

/** The heaviest weight and the most reps ever logged for `exId`, over every set of every workout. */
type LoggedWorkout = { entries?: ({ id?: string; sets?: unknown[] } | null)[] } | null
export interface Bests {
  w: number
  r: number
}
export function bestsFor(workouts: readonly LoggedWorkout[] | null | undefined, exId: string): Bests {
  let w = 0,
    r = 0
  for (const wk of workouts ?? [])
    for (const e of wk?.entries ?? []) {
      if (e?.id !== exId) continue
      for (const s of e.sets ?? [])
        for (const x of rowsOf(s)) {
          w = Math.max(w, numOf(x, 'w'))
          r = Math.max(r, numOf(x, 'r'))
        }
    }
  return { w, r }
}

/**
 * The row last time that set `i` of `sets` stands for: the same work set (the third work set
 * against last time's third), or the same warm-up. One side of a per-side set reads that side;
 * a per-side set against a plain one (or the other way round) has nothing to compare with.
 */
export function lastRowFor(
  lastSets: readonly SetRow[] | null | undefined,
  sets: readonly SetRow[] | null | undefined,
  i: number,
  side?: Side | null
): SetRow | null {
  const s = sets?.[i]
  if (!s || !lastSets?.length) return null
  const warm = isWarmupRow(s)
  const n = sets.slice(0, i).filter(x => isWarmupRow(x) === warm).length
  const prev = lastSets.filter(x => isWarmupRow(x) === warm)[n]
  if (!prev || !!side !== isSideSet(prev)) return null
  return side ? ((isSideSet(prev) ? prev.sides[side] : null) ?? null) : prev
}

/**
 * What looks mistyped in `row` ({ w, r }): a list of { f: 'w' | 'r', typed, ref, low }.
 * Too high: over twice the exercise's best (`best`, from bestsFor), and by at least 10 kg (20 lb)
 * or 10 reps, so a beginner's 10 kg after a best of 4 kg is not questioned. Too low: under a
 * third of the same set last time (`last`), and by at least 10 kg (20 lb) or 5 reps. An assisted
 * exercise's weight is help, where less is more and either way is normal, so it is not checked.
 * A first time (no best, no last time) checks nothing.
 */
export interface OddValue {
  f: 'w' | 'r'
  typed: number
  ref: number
  low?: true
}
export function oddValues(
  row: Partial<SetRow> | null | undefined,
  best: Bests,
  {
    unit = 'kg',
    assisted = false,
    last = null
  }: { unit?: string; assisted?: boolean; last?: Partial<SetRow> | null } = {}
): OddValue[] {
  const out: OddValue[] = []
  const w = Number(row?.w) || 0
  if (!assisted) {
    const odd = oddOne('w', w, best.w, Number(last?.w) || 0, unit === 'lb' ? 20 : 10, unit === 'lb' ? 20 : 10)
    if (odd) out.push(odd)
  }
  const odd = oddOne('r', Number(row?.r) || 0, best.r, Number(last?.r) || 0, 10, 5)
  if (odd) out.push(odd)
  return out
}

// One value more than twice the best and `up` past it, or under a third of last time and `down` short of it.
function oddOne(f: 'w' | 'r', v: number, best: number, last: number, up: number, down: number): OddValue | null {
  if (best > 0 && v > 2 * best && v - best >= up) return { f, typed: v, ref: best }
  if (last > 0 && v < last / 3 && last - v >= down) return { f, typed: v, ref: last, low: true }
  return null
}
