// Plate loading for a set row: which plates go on for THIS weight, from the plates you own.
//
// bar.ts knows the bar and splits what is beyond it per side. This module turns that number
// into plates ("45 + 5"), and does the same for a single stack (a dip belt, a landmine, a
// plate-loaded machine, a sled). Both read the plate inventory in S.plates: pairs per
// denomination, kept per unit like the bar weight is — a 45 lb plate is a 45 lb plate, a unit
// switch does not turn it into a 20.4 kg one — so a profile with no inventory of its own gets
// the standard set for its unit, six pairs of each, which is a rack, not a home gym.
//
// Logged weights stay the total on the bar (or the added load). Everything here is display.

import { exerciseOf as exOf } from './exercises.ts'
import { usesBar, barTypeWeight } from './bar.ts'
import { isBw } from './history.ts'
import { weightIncrement } from './progression.ts'
import { ownedWeightsFor, ownedFloor } from './dumbbells.ts'
import type { ExRef } from './exercises.ts'
import type { ExCfg, State, WeightUnit } from './model.ts'

type Profile = Partial<State> | null | undefined
/** One plate size and the pairs of it there are. */
export interface PlatePair {
  w: number
  n: number
}
export type LoadKind = 'pairs' | 'single' | 'none'
/** What one set row puts on the bar or the stack (rowLoad). */
export interface RowLoad {
  kind: 'pairs' | 'single'
  barOnly: boolean
  underBar?: boolean
  bar?: number
  perSide: number
  plates: number[]
  missing: number
}
/** Where a drop set's next weight may land: a weight step, or a snapping function, which may be
 *  told the weight the bar holds now (dropGrid). */
export type DropGrid = number | ((w: number, from?: number) => number)

/** The plate sizes the inventory editor lists, heaviest first, per unit. The kg list has the
 *  2, 1.5 and 1 kg change plates of gyms that stock whole and half kilos (#510, Discord "1 kg /
 *  2 kg discs"), and the lb list the 1 lb and 0.5 lb fractional plates. */
export const PLATE_SIZES: Record<WeightUnit, number[]> = {
  kg: [25, 20, 15, 10, 5, 2.5, 2, 1.5, 1.25, 1, 0.5],
  lb: [45, 35, 25, 15, 10, 5, 2.5, 1.25, 1, 0.5]
}
/** Sizes a gym without an inventory of its own is assumed NOT to have: the standard set, the
 *  one every profile had before, stays exactly what it was. */
const UNCOMMON: Record<WeightUnit, Set<number>> = { kg: new Set([2, 1.5, 1, 0.5]), lb: new Set([15, 1.25, 1, 0.5]) }
/** Pairs of each size the default inventory holds — plenty, the way a rack is. */
export const DEFAULT_PAIRS = 6

/** Equipment that loads a single stack rather than two sides of a bar. */
const SINGLE_EQ = new Set<unknown>(['weighted', 'sled machine'])

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0)
const unitOf = (S: Profile): WeightUnit => (S?.unit === 'lb' ? 'lb' : 'kg')

// Both choices this module reads are stored with the time they were made, the way a Structural
// Balance override is: S.loadKind[exId] is `{ kind, _ts }` and S.plates[unit] is
// `{ [size]: pairs, …, _ts }`. Going back to the default — the equipment's own loading, the
// standard plate set — is written as a stamped entry too (`kind: null`; a list with no sizes)
// rather than a deleted key, so it wins a sync against the other device's older choice instead
// of coming back from it (sync-merge.ts keeps whichever side set a key last).

/** The sizes of a stored plate list with their counts, `_ts` and junk keys left out. */
const sizesOf = (entry: unknown): [string, unknown][] =>
  entry && typeof entry === 'object' && !Array.isArray(entry) ? Object.entries(entry).filter(([k]) => num(k) > 0) : []

/** Whether this profile counts its own plates for its unit, rather than loading the standard set. */
const platesOf = (S: Profile): Record<string, unknown> =>
  S?.plates && typeof S.plates === 'object' ? (S.plates as Record<string, unknown>) : {}

export const ownsPlates = (S: Profile): boolean => sizesOf(platesOf(S)[unitOf(S)]).length > 0

/**
 * The plates this profile can load, heaviest first: [{ w, n }] with n pairs of each size (a
 * single stack loads both plates of a pair, see rowLoad). S.plates[unit] is { [size]: count, _ts }; absent or without any
 * size → the default set.
 */
export function inventoryFor(S: Profile): PlatePair[] {
  const unit = unitOf(S)
  const own = sizesOf(platesOf(S)[unit])
  const out: PlatePair[] = []
  if (own.length) {
    for (const [k, v] of own) {
      const w = num(k),
        n = Math.floor(num(v))
      if (w > 0 && n > 0) out.push({ w, n })
    }
  } else {
    for (const w of PLATE_SIZES[unit]) if (!UNCOMMON[unit].has(w)) out.push({ w, n: DEFAULT_PAIRS })
  }
  return out.sort((a, b) => b.w - a.w)
}

/**
 * S.plates with `n` pairs of size `w` for the profile's unit, stamped. The first change copies
 * the standard set in, so the list the inventory sheet shows is always the one the rows load from.
 */
export function withPlatePairs(S: Profile, w: number, n: unknown, now: number = Date.now()): Record<string, unknown> {
  const unit = unitOf(S)
  const list: Record<string, unknown> = ownsPlates(S)
    ? Object.fromEntries(sizesOf(platesOf(S)[unit]))
    : Object.fromEntries(inventoryFor(S).map(p => [p.w, p.n]))
  list[w] = Math.max(0, Math.round(num(n)))
  return { ...platesOf(S), [unit]: { ...list, _ts: now } }
}

/**
 * The sizes the inventory editor lists for this profile's unit, heaviest first: the usual ones,
 * plus any size of its own (#886: a gym with 3 and 4 kg plates, 0.25 kg micro plates).
 */
export function plateSizesFor(S: Profile): number[] {
  const unit = unitOf(S)
  const own = sizesOf(platesOf(S)[unit]).map(([k]) => num(k))
  return [...new Set([...PLATE_SIZES[unit], ...own])].sort((a, b) => b - a)
}

/** Whether a size is one a plate can be: positive, under 100, on the quarter grid the loader counts in. */
export const isPlateSize = (w: unknown): boolean => {
  const n = num(w)
  return n > 0 && n < 100 && Math.abs(n * Q - Math.round(n * Q)) < 1e-9
}

/** Whether `w` is one of the usual sizes for the profile's unit (a size of its own can be removed). */
export const isStandardPlate = (S: Profile, w: unknown): boolean => PLATE_SIZES[unitOf(S)].includes(num(w))

/**
 * S.plates without the size `w` for the profile's unit, stamped (#886). A usual size stays in the
 * editor at 0 pairs; a size of its own leaves the list. The rest of the list is kept as it was, the
 * standard set copied in first like withPlatePairs.
 */
export function withoutPlateSize(S: Profile, w: unknown, now: number = Date.now()): Record<string, unknown> {
  const unit = unitOf(S)
  const list: Record<string, unknown> = ownsPlates(S)
    ? Object.fromEntries(sizesOf(platesOf(S)[unit]))
    : Object.fromEntries(inventoryFor(S).map(p => [p.w, p.n]))
  if (isStandardPlate(S, w)) list[num(w)] = 0
  else for (const k of Object.keys(list)) if (num(k) === num(w)) delete list[k]
  // Nothing left at all would read as "the standard set" again; keep one zero so it stays "none".
  if (!Object.keys(list).length) list[PLATE_SIZES[unit][0] ?? 0] = 0
  return { ...platesOf(S), [unit]: { ...list, _ts: now } }
}

/** S.plates with the profile's unit back on the standard set: a stamped list with no sizes. */
export const withStandardPlates = (S: Profile, now: number = Date.now()): Record<string, unknown> => ({
  ...platesOf(S),
  [unitOf(S)]: { _ts: now }
})

/**
 * An exercise's own loading as S.loadKind stores it: 'pairs' | 'single' | 'none', or null when
 * the equipment decides. A bare string is how the first builds of plate loading stored it, and
 * still reads as that kind.
 */
export function loadKindOf(value: unknown): LoadKind | null {
  const k = value && typeof value === 'object' ? (value as { kind?: unknown }).kind : value
  return k === 'pairs' || k === 'single' || k === 'none' ? k : null
}

/** S.loadKind with the exercise's loading set to `kind`, or back on its equipment's for null. */
export const withLoadKind = (
  map: unknown,
  exId: string,
  kind: unknown,
  now: number = Date.now()
): Record<string, unknown> => ({
  ...((map || {}) as Record<string, unknown>),
  [exId]: { kind: loadKindOf(kind), _ts: now }
})

// The sizes a lift is loaded with, when that is fewer than you own (a squat without the 2.5s, a
// bench with them): S.plateUse[exId] = { unit, sizes, _ts }, stamped like S.loadKind. The entry
// under BAR_LIFTS is for every bar exercise without one of its own. An entry counts in its own unit
// only, and one without sizes is none, which is how the way back is stored.

/** The key of the sizes every bar exercise starts from. */
export const BAR_LIFTS = 'bar'

const useEntry = (S: Profile, key: string): number[] | null => {
  const e = S?.plateUse?.[key]
  if (!e || e.unit !== unitOf(S) || !Array.isArray(e.sizes)) return null
  const sizes = e.sizes.map(num).filter(w => w > 0)
  return sizes.length ? sizes : null
}

/** Whether the exercise has plate sizes of its own, rather than its bar's or all of them. */
export const hasOwnPlateUse = (S: Profile, exId: string): boolean => useEntry(S, exId) !== null

/** The plate sizes this exercise is held to, or null when it uses all you own. */
export function plateUseFor(S: Profile, exId: string | null | undefined): number[] | null {
  if (exId == null) return null
  return useEntry(S, exId) ?? (usesBar(exOf(exId)) ? useEntry(S, BAR_LIFTS) : null)
}

/** S.plateUse with the sizes of `key` (an exercise, or BAR_LIFTS) set, or taken away for null. */
export const withPlateUse = (
  S: Profile,
  key: string,
  sizes: readonly number[] | null,
  now: number = Date.now()
): NonNullable<State['plateUse']> => ({
  ...S?.plateUse,
  [key]: sizes?.length ? { unit: unitOf(S), sizes: [...sizes].sort((a, b) => b - a), _ts: now } : { _ts: now }
})

/** The plates this exercise loads from: the inventory, held to the sizes it uses. */
export function platesFor(S: Profile, exId: string | null | undefined): PlatePair[] {
  const inv = inventoryFor(S)
  const use = plateUseFor(S, exId)
  const held = use ? inv.filter(p => use.includes(p.w)) : inv
  // None of them owned any more (another gym's list): what is there is all there is to load.
  return held.length ? held : inv
}

/** The count of one size in this profile's inventory (0 when it has none). */
export const pairsOf = (S: Profile, w: number): number => inventoryFor(S).find(p => p.w === w)?.n || 0

// Everything is done in quarter-units so 1.25 and 2.5 stay exact integers.
const Q = 4
const q = (w: number): number => Math.round(w * Q)

/**
 * Plates for `weight`, from `inv` ([{ w, n }], heaviest first). Heaviest-first greedy when that
 * lands exactly — the way a bar is loaded in practice. When greedy misses (a home gym with one
 * pair of each size, an odd inventory) the fewest plates that hit the weight exactly, biased to
 * heavier plates on ties. When nothing hits it, the closest load BELOW and what is missing.
 *   → { plates: [w, …] heaviest first, missing: number }   (missing 0 = exact)
 */
export function plateStack(
  weight: unknown,
  inv: readonly PlatePair[] | null | undefined
): { plates: number[]; missing: number } {
  const requested = Math.max(0, num(weight))
  const target = Math.floor(requested * Q)
  if (target === 0) return { plates: [], missing: requested }
  const items = [...(inv || [])].filter(p => p.w > 0 && p.n > 0).sort((a, b) => b.w - a.w)
  // 1. greedy
  const greedy: number[] = []
  let left = target
  for (const p of items) {
    const unit = q(p.w)
    let k = Math.min(p.n, Math.floor(left / unit))
    while (k-- > 0) {
      greedy.push(p.w)
      left -= unit
    }
  }
  // At or beyond everything you own, greedy has already put every plate on and the rest is
  // missing. The search below would only find that again, with a table as long as the target:
  // a typo like 9999 in a weight field built it on every keystroke.
  const all = items.reduce((sum, p) => sum + q(p.w) * p.n, 0)
  if (left === 0 || target >= all) return { plates: greedy, missing: requested - (target - left) / Q }
  // 2. exact fit with the fewest plates: f[i][s] = min plates using sizes i.. to make s
  const n = items.length
  const INF = 1e9
  const f = Array.from({ length: n + 1 }, () => new Int32Array(target + 1).fill(INF))
  // Every index below is in range: f has n + 1 rows of target + 1, items has n.
  const at = (i: number): Int32Array => f[i]!
  at(n)[0] = 0
  for (let i = n - 1; i >= 0; i--) {
    const unit = q(items[i]!.w),
      cap = items[i]!.n
    const next = at(i + 1),
      row = at(i)
    for (let s = 0; s <= target; s++) {
      let best = next[s]!
      for (let k = 1; k <= cap && k * unit <= s; k++) {
        const v = next[s - k * unit]!
        if (v + k < best) best = v + k
      }
      row[s] = best
    }
  }
  // The heaviest reachable sum at or below the target (the target itself when it fits).
  let sum = target
  while (sum > 0 && at(0)[sum]! >= INF) sum--
  const plates: number[] = []
  let s = sum
  for (let i = 0; i < n; i++) {
    const item = items[i]!
    const unit = q(item.w),
      cap = item.n
    // Largest k that still leaves an optimal remainder → heavier plates on ties.
    for (let k = Math.min(cap, Math.floor(s / unit)); k >= 0; k--) {
      if (at(i + 1)[s - k * unit]! + k === at(i)[s]) {
        for (let j = 0; j < k; j++) plates.push(item.w)
        s -= k * unit
        break
      }
    }
  }
  return { plates, missing: requested - sum / Q }
}

/**
 * Going from one stack to the next: what comes off and what goes on (multiset difference),
 * each heaviest first. { strip: [w…], add: [w…] } — both empty when nothing changes.
 */
export function plateDelta(
  prev: readonly number[] | null | undefined,
  next: readonly number[] | null | undefined
): { strip: number[]; add: number[] } {
  const count = (arr: readonly number[] | null | undefined) => {
    const m = new Map<number, number>()
    for (const w of arr || []) m.set(w, (m.get(w) || 0) + 1)
    return m
  }
  const a = count(prev),
    b = count(next)
  const strip: number[] = [],
    add: number[] = []
  for (const [w, n] of a) for (let i = 0; i < n - (b.get(w) || 0); i++) strip.push(w)
  for (const [w, n] of b) for (let i = 0; i < n - (a.get(w) || 0); i++) add.push(w)
  const desc = (x: number, y: number) => y - x
  return { strip: strip.sort(desc), add: add.sort(desc) }
}

/**
 * How an exercise's weight is loaded: 'pairs' (a bar or a two-post machine — plates split per
 * side beyond the bar), 'single' (one stack: dip belt, landmine, plate-loaded machine, sled — all
 * of it beyond the base weight), 'none' (dumbbells, kettlebells, cables, pin machines, bands).
 * The user's own choice in S.loadKind (loadKindOf) wins; otherwise bar equipment → pairs,
 * body-weight and "weighted" exercises and sleds → single (the added load is what you hang on),
 * the rest → none.
 * A band's "weight" is its tension, not plates, so bands are none even though isBw counts them.
 */
export function loadKindFor(S: Profile, cfgOrId: ExCfg | string | null | undefined): LoadKind {
  const cfg: ExCfg = typeof cfgOrId === 'string' ? { id: cfgOrId } : cfgOrId || {}
  const ex = exOf(cfg.id)
  const kinds = S?.loadKind && typeof S.loadKind === 'object' ? (S.loadKind as Record<string, unknown>) : {}
  const own = loadKindOf(cfg.id == null ? undefined : kinds[cfg.id])
  if (own) return own
  if (usesBar(ex)) return 'pairs'
  if (ex?.eq === 'band' || ex?.eq === 'resistance band') return 'none'
  if (SINGLE_EQ.has(ex?.eq) || isBw(cfg)) return 'single'
  return 'none'
}

/**
 * The weight that is there before any plate goes on, in the profile unit: the bar for bar
 * exercises (S.barWeights override, 0 = "no bar", else your bar for the type in S.barDefaults,
 * else the built-in), the explicit override for anything else (a sled's own weight), 0 otherwise.
 */
export function baseWeightFor(S: Profile, exOrId: ExRef): number {
  const ex = exOf(exOrId)
  if (!ex) return 0
  const own = S?.barWeights?.[ex.id]
  if (typeof own === 'number' && own >= 0) return own
  return barTypeWeight(S, ex.eq ?? '') ?? 0
}

/**
 * The load line for one set row: null when there is nothing to load (kind none, no weight);
 * { barOnly: true } when the weight is at or below the base; otherwise the stack for the
 * per-side (pairs) or total (single) load plus what is missing from the inventory.
 *   → { kind, perSide, plates, missing, barOnly }
 */
export function rowLoad(
  kind: unknown,
  weight: unknown,
  base: unknown,
  inv: readonly PlatePair[] | null | undefined
): RowLoad | null {
  if (kind !== 'pairs' && kind !== 'single') return null
  const w = num(weight)
  if (!(w > 0)) return null
  const b = Math.max(0, num(base))
  // Under the bar is not "bar only": a weight no bar this heavy can show, which usually means the
  // log counts the plates without the bar (Discord, 2026-11-04). `bar` names it for the line.
  if (w <= b)
    return { kind, barOnly: true, ...(w < b ? { underBar: true, bar: b } : {}), perSide: 0, plates: [], missing: 0 }
  const perSide = Math.round(((w - b) / (kind === 'pairs' ? 2 : 1)) * 100) / 100
  // The inventory counts pairs. A bar takes one plate of a pair per side; a single stack can
  // take both, so one pair of 20s is two 20s on a sled, not one.
  const stock = kind === 'single' ? (inv || []).map(p => ({ ...p, n: p.n * 2 })) : inv
  const { plates, missing } = plateStack(perSide, stock)
  return { kind, barOnly: false, perSide, plates, missing }
}

/** Two rows load the same when their stacks match, both are (or are not) bar-only, and the same amount is missing. */
export const sameLoad = (a: RowLoad | null | undefined, b: RowLoad | null | undefined): boolean =>
  !!a &&
  !!b &&
  a.barOnly === b.barOnly &&
  !!a.underBar === !!b.underBar &&
  a.missing === b.missing &&
  a.plates.length === b.plates.length &&
  a.plates.every((w, i) => w === b.plates[i])

/** How far from the asked weight, as a share of the bar's, one plate a side may leave it. */
const ONE_PLATE_REACH = 0.1

/**
 * The load nearest to `target` you get to from `from` without rebuilding the bar: slide the outer
 * plates off, then put at most one on each side. From 275 lb that offers 225, 235 and 245, not the
 * 230 that needs 2.5s. 315 at 15% less is 275 (a 45 off, a 25 on), not 265 (two 10s in its place).
 * Only where one plate would miss by more than a tenth of the bar, as on a light one, does it take
 * a second or a third. Always lighter than `from`; a tie goes to the lighter load.
 */
export function lighterLoad(
  from: number,
  target: number,
  base: number,
  kind: 'pairs' | 'single',
  inv: readonly PlatePair[]
): number {
  const per = kind === 'pairs' ? 2 : 1
  const stock = inv.map(p => ({ w: p.w, n: kind === 'single' ? p.n * 2 : p.n }))
  if (!(from > base)) return from
  const { plates } = plateStack((from - base) / per, stock)
  let best = base
  const tryLoad = (side: number): void => {
    const w = base + per * side
    const gap = Math.abs(w - target) - Math.abs(best - target)
    if (w < from && (gap < 0 || (gap === 0 && w < best))) best = w
  }
  const add = (on: readonly number[], side: number, more: number): void => {
    tryLoad(side)
    if (!more) return
    for (const p of stock) {
      if (on.filter(w => w === p.w).length < p.n) add([...on, p.w], side + p.w, more - 1)
    }
  }
  for (let more = 1; more <= 3; more++) {
    for (let keep = 0; keep <= plates.length; keep++) {
      const on = plates.slice(0, keep)
      add(
        on,
        on.reduce((sum, w) => sum + w, 0),
        more
      )
    }
    if (Math.abs(best - target) <= from * ONE_PLATE_REACH) break
  }
  return best
}

/**
 * Where a drop-set's next weight may land (workout-model.ts nextDropWeight): on the dumbbells
 * this profile owns for a dumbbell lift, on the plates
 * this profile owns when it has counted them and the exercise is plate-loaded — the heaviest load
 * at or below the drop that those plates make — else on the exercise's own weight step. A drop
 * rounded to .5 read 48.5 kg on a bar that loads in 2.5s (QA 1.3.9). An exercise held to some plate
 * sizes (plateUseFor) goes by those, and from a known weight to the nearest easy load (lighterLoad).
 */
export function dropGrid(S: Profile, cfg: ExCfg | null | undefined): DropGrid {
  // A dumbbell lift with the bells you own listed (issue #376) drops to the heaviest one at or
  // under the drop: a 20% drop from 21 kg is 16.8, and the rack holds a 15.
  const owned = ownedWeightsFor(S, cfg)
  if (owned) return (w: number) => ownedFloor(owned, w)
  const kind = loadKindFor(S, cfg)
  const limited = plateUseFor(S, cfg?.id) !== null
  if ((ownsPlates(S) || limited) && (kind === 'pairs' || kind === 'single')) {
    const base = baseWeightFor(S, cfg?.id)
    const inv = platesFor(S, cfg?.id)
    const per = kind === 'pairs' ? 2 : 1
    return (w: number, from?: number) => {
      if (limited && from != null && from > base) return lighterLoad(from, w, base, kind, inv)
      if (w <= base) return base > 0 ? base : w
      // Past the base, with kind pairs or single, rowLoad always returns a load.
      const { perSide, missing } = rowLoad(kind, w, base, inv) ?? { perSide: 0, missing: 0 }
      return base + per * Math.max(0, perSide - missing)
    }
  }
  return weightIncrement(cfg, S?.unit === 'lb' ? 'lb' : 'kg')
}
