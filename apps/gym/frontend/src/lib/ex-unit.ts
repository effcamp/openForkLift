// A weight unit per exercise (#657): lb dumbbells next to kg barbell plates in the same gym.
//
// Storage does not move. Every weight in state stays in the profile's unit (S.unit), so the
// workouts, the stats, the records, the sync, the API, the MCP server, the Coach and the CSV
// export read exactly the numbers they always read. An exercise can be pinned to the other unit
// (S.exUnit[id] = { unit, _ts }, a stamped map like S.dbLoad), and then it is shown and typed in
// that unit: its rows, steppers, plates, bars, dumbbell and stack lists, increments, warm-ups,
// "last time", records, history and chart. Totals that mix exercises stay in the profile unit.
//
// The conversion sits at the edge. `exView(S, id)` is the state as that exercise sees it: the
// unit swapped and the exercise's own weights converted exactly (lib/units.ts convertExact, three
// places), everything else untouched. The helpers that build, progress and plate-load a lift take
// any state, so they run on the view unchanged and land on the pinned unit's grid (5 lb steps,
// the lb plate set). What comes out goes back through `stored*`, four places in the profile unit:
// 45 lb is stored as 20.4117 kg and shows 45 lb again. A number that was shown and not changed
// is kept as it was stored, so opening and saving never moves it by a rounding.
//
// An exercise that is not pinned, or pinned to the profile's own unit, gets the state itself back
// from every helper here: nothing changes for it. Older apps do not know the map and show the
// stored numbers in the profile unit, which is what they are.
import {
  convertExact,
  convertStep,
  exUnitPin,
  mapEntryWeights,
  mapSetWeights,
  mapTargetWeights,
  EXACT_STORE,
  EXACT_VIEW
} from './units.ts'

import type { Conv } from './units.ts'
import type { Entry, ExCfg, SetRow, State, WeightUnit } from '../types/model.ts'

export { exUnitPin }

type Profile = Partial<State> | null | undefined
type Rec = Record<string, unknown>

const isMap = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
/** The profile's unit. */
export const profileUnit = (S: Profile): WeightUnit => (S?.unit === 'lb' ? 'lb' : 'kg')
/** The unit this exercise is shown and typed in: its pin, else the profile's. */
export const exUnitOf = (S: Profile, exId: string | null | undefined): WeightUnit =>
  exUnitPin(S, exId) || profileUnit(S)
/** Whether this exercise reads its weights in a unit other than the profile's. */
export const exConverted = (S: Profile, exId: string | null | undefined): boolean =>
  exUnitOf(S, exId) !== profileUnit(S)

/**
 * S.exUnit with the exercise pinned to `unit`, or back on the profile's (null). The way back is a
 * stamped null rather than a deleted key, so it wins a sync against the other device's pin.
 */
export const withExUnit = (map: unknown, exId: string, unit: unknown, now: number = Date.now()): Rec => ({
  ...(isMap(map) ? map : {}),
  [exId]: { unit: unit === 'kg' || unit === 'lb' ? unit : null, _ts: now }
})

/** A stored weight (profile unit) as the exercise shows it. */
export function shownWeight<V>(S: Profile, exId: string | null | undefined, w: V): V | number {
  if (!exConverted(S, exId)) return w
  return convertExact(w, profileUnit(S), exUnitOf(S, exId), EXACT_VIEW)
}

// Back from the exercise's unit to the profile's. `old` is the stored number the shown one came
// from, when there is one: unchanged on screen, it is kept to the last place.
const backOf =
  (from: WeightUnit, to: WeightUnit): Conv =>
  (v, old) => {
    if (v == null || v === '' || !Number.isFinite(Number(v))) return v
    if (old != null && Number.isFinite(Number(old)) && convertExact(old, to, from, EXACT_VIEW) === Number(v)) return old
    return convertExact(v, from, to, EXACT_STORE)
  }
const backIncOf =
  (from: WeightUnit, to: WeightUnit): Conv =>
  (v, old) => {
    if (!(Number(v) > 0)) return v
    if (old != null && convertStep(old, to, from, EXACT_VIEW) === Number(v)) return old
    return convertStep(v, from, to, EXACT_STORE)
  }

/** A weight typed or stepped in the exercise's unit, as it is stored (profile unit). */
export function storedWeight(S: Profile, exId: string | null | undefined, v: unknown, old?: unknown): unknown {
  if (!exConverted(S, exId)) return v
  return backOf(exUnitOf(S, exId), profileUnit(S))(v, old)
}

const viewFns = (S: Profile, exId: string | null | undefined): [Conv, Conv] => {
  const from = profileUnit(S),
    to = exUnitOf(S, exId)
  return [(v: unknown) => convertExact(v, from, to, EXACT_VIEW), (v: unknown) => convertStep(v, from, to, EXACT_VIEW)]
}
const storeFns = (S: Profile, exId: string | null | undefined): [Conv, Conv] => {
  const from = exUnitOf(S, exId),
    to = profileUnit(S)
  return [backOf(from, to), backIncOf(from, to)]
}

/** An exercise's config (a routine slot, a session target) in the exercise's unit. */
export function viewTarget<T extends ExCfg | null | undefined>(S: Profile, exId: string | null | undefined, cfg: T): T {
  if (!cfg || !exConverted(S, exId)) return cfg
  const [c, inc] = viewFns(S, exId)
  return mapTargetWeights(cfg, c, null, inc)
}
/** A config edited in the exercise's unit, back in the profile's. `prev` is the stored one it was opened from. */
export function storedTarget<T extends ExCfg | null | undefined>(
  S: Profile,
  exId: string | null | undefined,
  cfg: T,
  prev?: unknown
): T {
  if (!cfg || !exConverted(S, exId)) return cfg
  const [c, inc] = storeFns(S, exId)
  return mapTargetWeights(cfg, c, prev, inc)
}
/** One set row (with its sides and drops) in the exercise's unit. */
export function viewRow<T extends SetRow | null | undefined>(S: Profile, exId: string | null | undefined, row: T): T {
  if (!row || !exConverted(S, exId)) return row
  return mapSetWeights(row, viewFns(S, exId)[0])
}
// Every stored weight of `prev` by the number it shows: a value shown and not changed is found
// again even when its row moved (a set added above it, a warm-up inserted), and keeps its stored
// value to the last place.
const knownOf = <P>(
  S: Profile,
  exId: string | null | undefined,
  prev: P | null | undefined,
  walk: (p: P, c: Conv) => unknown
): Map<unknown, unknown> => {
  const known = new Map<unknown, unknown>()
  if (!prev) return known
  const [view] = viewFns(S, exId)
  walk(prev, x => {
    if (x != null && Number.isFinite(Number(x))) known.set(view(x), x)
    return x
  })
  return known
}
const backKnown =
  (back: Conv, known: Map<unknown, unknown>): Conv =>
  (v, old) => {
    const kept = back(v, old)
    if (old != null && kept === old) return kept
    return known.has(Number(v)) ? known.get(Number(v)) : kept
  }

/** A row changed in the exercise's unit, back in the profile's; `prev` is the stored row. */
export function storedRow<T extends SetRow | null | undefined>(
  S: Profile,
  exId: string | null | undefined,
  row: T,
  prev?: SetRow | null
): T {
  if (!row || !exConverted(S, exId)) return row
  const known = knownOf(S, exId, prev, (r: SetRow, c) => mapSetWeights(r, c))
  return mapSetWeights(row, backKnown(storeFns(S, exId)[0], known), prev)
}
/** A session entry in the exercise's unit. */
export function viewEntry<T extends Entry | null | undefined>(S: Profile, entry: T): T {
  if (!entry || !exConverted(S, entry.id)) return entry
  const [c, inc] = viewFns(S, entry.id)
  return mapEntryWeights(entry, c, null, inc)
}
/** An entry built or changed in the exercise's unit, back in the profile's; `prev` is the stored one, if any. */
export function storedEntry<T extends Entry | null | undefined>(S: Profile, entry: T, prev?: Entry | null): T {
  if (!entry || !exConverted(S, entry.id)) return entry
  const [c, inc] = storeFns(S, entry.id)
  const known = knownOf(S, entry.id, prev, (e: Entry, k) => mapEntryWeights(e, k, null, x => x))
  return mapEntryWeights(entry, backKnown(c, known), prev, inc)
}

// One view per state and exercise: the store hands out a new state on every change, and a render
// asks for the same view many times over.
const VIEWS = new WeakMap<object, Map<string, State>>()
// The history as each exercise sees it, by the workouts array it was made from (exView).
const HISTORY_VIEWS = new WeakMap<object, Map<string, State['workouts']>>()

/**
 * The state as this exercise sees it (see the top of the file): `unit` is the exercise's, and its
 * entries in every workout and in the running session, its slots in every routine, its kept
 * working weight and its bar are converted to it. A session that holds the exercise has its body
 * weight converted too, for the lifts that add it. The state itself for an exercise in the
 * profile's unit. For reading only: write through the `stored*` helpers.
 */
export function exView<T extends State | null | undefined>(S: T, exId: string | null | undefined): T {
  if (!S || typeof S !== 'object' || exId == null || !exConverted(S, exId)) return S
  let byEx = VIEWS.get(S)
  if (!byEx) VIEWS.set(S, (byEx = new Map()))
  const had = byEx.get(exId)
  if (had) return had as T
  const from = profileUnit(S),
    to = exUnitOf(S, exId)
  const [c] = viewFns(S, exId)
  const session = <W extends State['active']>(w: W): W => {
    if (!w || !Array.isArray(w.entries) || !w.entries.some(e => e?.id === exId)) return w
    const out = { ...w, entries: w.entries.map(e => (e?.id === exId ? viewEntry(S, e) : e)) }
    if (Number.isFinite(Number(w.bw)) && w.bw != null) out.bw = convertExact(w.bw, from, to, EXACT_VIEW)
    return out
  }
  const V: State = { ...S, unit: to }
  if (Array.isArray(S.workouts)) {
    // The history is the same array through a whole workout (only S.active changes), so its
    // converted copy is kept by that array and reused: every tap makes a new state, and each
    // pinned exercise on screen walked years of sessions again.
    let seen = HISTORY_VIEWS.get(S.workouts)
    if (!seen) HISTORY_VIEWS.set(S.workouts, (seen = new Map()))
    const key = String(exId) + '|' + from + '|' + to
    let list = seen.get(key)
    if (!list) seen.set(key, (list = S.workouts.map(session)))
    V.workouts = list
  }
  if (S.active) V.active = session(S.active)
  if (Array.isArray(S.routines)) {
    V.routines = S.routines.map(r =>
      Array.isArray(r?.ex) && r.ex.some(x => x?.id === exId)
        ? { ...r, ex: r.ex.map(x => (x?.id === exId ? viewTarget(S, exId, x) : x)) }
        : r
    )
  }
  if (Array.isArray(S.bodyweight)) {
    const cw = (w: unknown): unknown => convertExact(w, from, to, EXACT_VIEW)
    V.bodyweight = S.bodyweight.map(b =>
      b && b.w != null
        ? {
            ...b,
            w: cw(b.w) as number,
            ...(Array.isArray(b.ins)
              ? { ins: (b.ins as (Rec | null)[]).map(r => (r && r.w != null ? { ...r, w: cw(r.w) } : r)) }
              : {})
          }
        : b
    )
  }
  const kept = S.exWeights?.[exId]
  // An old profile may keep a bare number here, not { w }.
  if (kept != null)
    V.exWeights = { ...S.exWeights, [exId]: (isMap(kept) ? { ...kept, w: c(kept.w) } : c(kept)) as { w?: number } }
  // A bar of the exercise's own: 0 is "no bar" in both units. Without one the bar type's default
  // for the exercise's unit applies (lib/bar.ts reads `unit`), so a pinned barbell gets 45 lb.
  const bar = S.barWeights?.[exId]
  if (typeof bar === 'number' && bar > 0) V.barWeights = { ...S.barWeights, [exId]: c(bar) as number }
  byEx.set(exId, V)
  return V as T
}

/** A bar weight for the exercise typed in its unit, as S.barWeights stores it. */
export const storedBar = (S: Profile, exId: string | null | undefined, v: number): unknown =>
  v > 0 ? storedWeight(S, exId, v, exId == null ? undefined : S?.barWeights?.[exId]) : v

/**
 * Change one entry of the running session in its own unit: `fn` gets the entry as the exercise
 * shows it and changes it in place, the way it changes a stored one, and what it leaves is stored
 * back in the profile's unit. `s` is a state being changed (a store update's draft).
 */
export function inEntryUnit<R, E extends Entry = Entry>(s: State, idx: number, fn: (e: E) => R): R {
  const active = s?.active
  const e = active?.entries?.[idx]
  // Callers name an entry that is there; a missing one reaches fn as undefined, as it always did.
  if (!active || !e || !exConverted(s, e.id)) return fn(e as E)
  const v = viewEntry(s, e)
  const out = fn(v as E)
  active.entries[idx] = storedEntry(s, v, e)
  return out
}

/** " (lb)" after a line of sets of an exercise shown in a unit other than the profile's, else "". */
export const exUnitTag = (S: Profile, exId: string | null | undefined): string =>
  exConverted(S, exId) ? ` (${exUnitOf(S, exId)})` : ''
