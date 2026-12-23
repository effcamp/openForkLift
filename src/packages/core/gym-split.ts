// Numbers per gym and per machine brand (#988, idea by RobinRHL, the brand-as-label design from
// lodepav's write-up in that issue, rebuilt here).
//
// The same cable row is 15 kg in one gym and 10 in the other: different pulleys, different
// brands. With one history for both, "last time" and the next weight are wrong in one of the two
// gyms every single time. An exercise can therefore be split (Exercise → Per gym):
//
//   S.exGym = { [exId]: { split: true, brands: { [gymId]: 'Life Fitness' }, _ts } }
//
// a map with one synced record per key, so each
// exercise's choice syncs on its own. A gym is an equipment profile (lib/equipment.ts), the one
// a session runs at is `active.gym` and every saved workout keeps it (`w.gym`, #808). A split
// exercise also keeps the brand it was done on with each logged entry (`entry.brand`).
//
// Reading back, for a split exercise, only the sessions that match where you are now count, so
// "last time", the rows a session opens with and the progression all follow the gym:
//   - an entry with a brand matches the same brand, at any gym (same brand, same machine);
//   - an entry without one matches the same gym;
//   - an entry with a brand but none set now matches the same gym (the brand went, the gym stayed).
// When nothing matches yet, the sessions with no gym at all (logged before any gym existed) stand
// in, so a split does not throw away the history from before it. Another gym's or another brand's
// sessions never do: a first visit starts from the plan, as a new exercise would.
//
// An exercise that is not split reads everything, exactly as before; nothing here runs for it.

import { leavesNoTrace } from './cut-sets.ts'
import type { Entry } from './model.ts'
import { textOf } from './text.ts'

type Obj = Record<string, unknown>
const isMap = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
export const BRAND_MAX = 40

/** A gym (an equipment profile) by its id. */
export type GymId = string
/** One exercise's entry in S.exGym. */
export interface ExGym {
  split?: boolean
  brands?: Record<GymId, string>
  _ts?: number
}
/** A logged entry, as far as the split reads it. */
interface PlacedEntry {
  id: string
  brand?: unknown
}
/** A workout, as far as the split reads it: its gym and its entries. */
interface PlacedWorkout {
  gym?: unknown
  /** Always there on a saved workout; a stored one that lost it is read as empty. */
  entries?: (PlacedEntry | null)[]
}
/** What the split reads of the profile. */
export interface GymSplitState {
  exGym?: unknown
  active?: unknown
  activeEquipId?: GymId | null
  workouts?: (PlacedWorkout | null)[]
}
/** Where an exercise is done, or where an entry was. */
export interface PlaceContext {
  gym: GymId | null
  brand: string
}
/** One place in the "All gyms" chooser. */
export interface Place {
  key: string
  label: string
  n: number
}
type Maybe<T> = T | null | undefined
const gymIdOf = (v: unknown): GymId | null => (isMap(v) && v.id != null ? (v.id as GymId) : null)

/** The brand as typed, tidied: trimmed, inner spaces folded, at most BRAND_MAX characters. */
export const cleanBrand = (v: unknown): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, BRAND_MAX) : ''
// Compared without case: "life fitness" and "Life Fitness" are one machine.
const sameBrand = (a: string, b: string): boolean =>
  cleanBrand(a).toLocaleLowerCase() === cleanBrand(b).toLocaleLowerCase()

const entryOf = (S: Maybe<GymSplitState>, exId: string): ExGym | null => {
  const all = S?.exGym
  return isMap(all) && isMap(all[exId]) ? all[exId] : null
}

/** Whether this exercise keeps its numbers per gym. */
export const isGymSplit = (S: Maybe<GymSplitState>, exId: string): boolean => entryOf(S, exId)?.split === true

/** The brand this exercise is done on at gym `gymId`, or ''. */
export const brandAt = (S: Maybe<GymSplitState>, exId: string, gymId: GymId | null | undefined): string => {
  const b = entryOf(S, exId)?.brands
  return gymId != null && isMap(b) ? cleanBrand(b[gymId]) : ''
}

/** The gym the numbers are read for: the running session's, else the active profile. */
export const currentGymId = (S: Maybe<GymSplitState>): GymId | null =>
  (isMap(S?.active) ? gymIdOf(S.active.gym) : null) ?? S?.activeEquipId ?? null

/** Where a split exercise is being done now: `{ gym, brand }`. */
export const contextOf = (S: Maybe<GymSplitState>, exId: string): PlaceContext => {
  const gym = currentGymId(S)
  return { gym, brand: brandAt(S, exId, gym) }
}

/**
 * S.exGym with `patch` ({ split?, brand?, gymId? }) applied to one exercise, stamped. A brand is
 * set for `gymId`; an empty one is removed. Never mutates `map`.
 */
export function withExGym(
  map: unknown,
  exId: string,
  { split, brand, gymId }: { split?: boolean; brand?: string; gymId?: GymId | null } = {},
  now: number = Date.now()
): Record<string, unknown> {
  const all = isMap(map) ? map : {}
  const cur: ExGym = isMap(all[exId]) ? all[exId] : {}
  const brands: Record<GymId, string> = { ...(isMap(cur.brands) ? cur.brands : {}) }
  if (brand !== undefined && gymId != null) {
    const b = cleanBrand(brand)
    if (b) brands[gymId] = b
    else Reflect.deleteProperty(brands, gymId)
  }
  const next: ExGym = { split: split ?? cur.split === true, _ts: now }
  if (Object.keys(brands).length) next.brands = brands
  return { ...all, [exId]: next }
}

/** Where a saved entry was done: `{ gym, brand }`, either may be null/''. */
export const entryContext = (w: Maybe<{ gym?: unknown }>, en: Maybe<{ brand?: unknown }>): PlaceContext => ({
  gym: gymIdOf(w?.gym),
  brand: cleanBrand(en?.brand)
})

/** Whether a saved entry counts for a split exercise done at `ctx` (see the rules above). */
export function matchesContext(entryCtx: PlaceContext, ctx: PlaceContext): boolean {
  if (entryCtx.brand && ctx.brand) return sameBrand(entryCtx.brand, ctx.brand)
  return entryCtx.gym != null && entryCtx.gym === ctx.gym
}
const unlabelled = (c: PlaceContext): boolean => c.gym == null && !c.brand

// One view per (workouts list, exercise, place): the readers ask many times per render.
const cache = new WeakMap<object, Map<string, (PlacedWorkout | null)[]>>()

/**
 * S as a split exercise sees it from where it is done now: the workouts with that exercise's
 * entries from other gyms or brands taken out (the workouts themselves and every other exercise
 * left as they are). S itself for an exercise that is not split, or when there are no workouts.
 */
export function gymSplitView<S extends Maybe<GymSplitState>>(S: S, exId: string): S {
  const all = S?.workouts
  if (!S || !isGymSplit(S, exId) || !Array.isArray(all) || !all.length) return S
  const ctx = contextOf(S, exId)
  const key = `${exId}\u0000${textOf(ctx.gym)}\u0000${ctx.brand.toLocaleLowerCase()}`
  let byKey = cache.get(all)
  if (!byKey) {
    byKey = new Map()
    cache.set(all, byKey)
  }
  let workouts = byKey.get(key)
  if (!workouts) {
    const has = (w: PlacedWorkout | null): w is Required<PlacedWorkout> => (w?.entries ?? []).some(e => e?.id === exId)
    // An easy session says nothing about the next one, so it doesn't make this a place with a history either.
    const counts = (w: PlacedWorkout, e: PlacedEntry): boolean =>
      matchesContext(entryContext(w, e), ctx) && !leavesNoTrace(w as { easy?: unknown }, e as Entry)
    const anyMatch = all.some(w => has(w) && w.entries.some(e => e?.id === exId && counts(w, e)))
    const keep = (w: PlacedWorkout, e: PlacedEntry) => {
      const c = entryContext(w, e)
      return anyMatch ? matchesContext(c, ctx) : unlabelled(c)
    }
    workouts = all.map(w => {
      if (!has(w)) return w
      const entries = w.entries.filter(e => !(e?.id === exId) || keep(w, e))
      return entries.length === w.entries.length ? w : { ...w, entries }
    })
    byKey.set(key, workouts)
  }
  return { ...S, workouts }
}

/** The line a split exercise shows in a workout: "Big gym · Life Fitness", or '' when not split. */
export function splitLabel(S: Maybe<GymSplitState>, exId: string, gymName?: string | null): string {
  if (!isGymSplit(S, exId)) return ''
  const { brand } = contextOf(S, exId)
  return [gymName || '', brand].filter(Boolean).join(' · ')
}

/** The key a saved entry's place goes by in a chooser: its brand, else its gym, else null. */
export const placeKey = (w: Maybe<{ gym?: unknown }>, en: Maybe<{ brand?: unknown }>): string | null => {
  const c = entryContext(w, en)
  return c.brand ? 'b:' + c.brand.toLocaleLowerCase() : c.gym != null ? 'g:' + textOf(c.gym) : null
}

/**
 * Every place an exercise was done at, newest first: `[{ key, label, n }]`, a brand by its name
 * and a gym by the name the workout saved. For the "All gyms" chooser of an exercise's history.
 */
export function placesOf(S: Maybe<GymSplitState>, exId: string): Place[] {
  const out = new Map<string, Place>()
  const ws = Array.isArray(S?.workouts) ? S.workouts : []
  for (let i = ws.length - 1; i >= 0; i--) {
    const w = ws[i]
    for (const en of w?.entries ?? []) {
      if (!en || en.id !== exId) continue
      const key = placeKey(w, en)
      if (!key) continue
      const got = out.get(key)
      if (got) {
        got.n++
        continue
      }
      const gym = w?.gym
      out.set(key, { key, label: cleanBrand(en.brand) || textOf((isMap(gym) && gym.name) || '').trim(), n: 1 })
    }
  }
  return [...out.values()]
}

/** S with only the entries of `exId` done at place `key` (placesOf); S itself for no key. */
export function onlyPlace<S extends Maybe<GymSplitState>>(S: S, exId: string, key: string | null | undefined): S {
  const all = S?.workouts
  if (!S || !key || !Array.isArray(all)) return S
  return {
    ...S,
    workouts: all.map(w => {
      if (!w || !(w.entries ?? []).some(e => e?.id === exId)) return w
      return { ...w, entries: (w.entries ?? []).filter(e => !(e?.id === exId) || placeKey(w, e) === key) }
    })
  }
}
