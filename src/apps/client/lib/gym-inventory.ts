// Equipment per gym (#808): the plates, dumbbells, bars and machine stacks of each equipment profile.
//
// An equipment profile ("Home", "Big gym", Settings → Equipment) has always said which kinds of kit
// a place has. Since 1.4.4 it also keeps that place's inventories, in the same shapes the settings
// had before (core/plates.ts, core/dumbbells.ts, core/bar.ts), as fields of the profile entry:
//
//   equipProfiles: [{ id, name, equipment, accV, plates, dumbbells, barDefaults, stackWeights }]
//
// The top-level S.plates, S.dumbbells, S.barDefaults and S.stackWeights stay where they were and
// hold the ACTIVE gym's inventory: a working copy, mirrored both ways. That is the chosen path, for
// three reasons:
//   - every reader (set-row plate lines, rowLoad, dumbbell steps, warm-up ramps, progression and
//     %1RM rounding, drops, the watch's steps, the Coach's "owns no dumbbells") already reads them
//     from S and keeps doing so, so switching the gym switches all of it without touching them;
//   - an older app (1.4.3 and before) reads and edits those same fields and keeps working on the
//     gym that is active, while the other gyms' copies sit in profile fields it never touches
//     (its merge keeps an entry's unknown fields);
//   - the sync needs no new rule: a gym is a record like any other, and so is a top-level list.
//
// `S.invGym` names the profile the top-level copy belongs to. When it differs from
// `activeEquipId` (an older app switched the profile, which knows nothing of inventories), the
// copy is first given back to that profile and then the active one's is loaded. syncGymInventory
// runs on every change (useStore update) and settles the two copies:
//   - a profile without a field gets the top-level one (the migration: on update every existing
//     profile starts with exactly what you had, so nothing changes for anyone);
//   - a top-level field changed by this change goes into the active profile;
//   - otherwise (a sync brought a difference) the side edited last wins, per unit or per exercise
//     where the field carries its own `_ts`; the bars, and a tie, keep the top-level copy, which is
//     what an older app edits.
// With no profile at all nothing here does anything: the top-level fields are the inventory.
import { t } from '@forklift/core/i18n'
import { dropGrid } from '@forklift/core/plates'
import { exConverted } from '@forklift/core/ex-unit'
import { modeOf } from '@forklift/core/history'
import type { EquipProfile, ExCfg, SetRow, State, Workout } from '@forklift/core/model'

type Obj = Record<string, unknown>
/** The profile as this file reads it: the active gym's copy at the top, the gyms' own in equipProfiles. */
type GymState = Partial<State> & { invGym?: unknown }

export const INV_KEYS: readonly string[] = ['plates', 'dumbbells', 'barDefaults', 'stackWeights']
// The fields whose entries carry their own `_ts` (per unit, per exercise).
const STAMPED = new Set(['plates', 'dumbbells', 'stackWeights'])

const isMap = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const clone = <V>(v: V): V => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as V))
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const norm = (v: unknown): Obj => (isMap(v) ? v : {})
const stampOf = (v: unknown): number => (isMap(v) ? Number(v._ts) || 0 : 0)
const isGym = (p: unknown): p is EquipProfile => !!p && (p as EquipProfile).id != null

/** The equipment profiles, each one a gym. */
export const gymsOf = (S: GymState | null | undefined): EquipProfile[] => list(S?.equipProfiles).filter(isGym)
/** The gym whose inventory is in use: the active equipment profile, filter on or off. */
export const activeGym = (S: GymState | null | undefined): EquipProfile | null =>
  gymsOf(S).find(p => p.id === S?.activeEquipId) || null
export const gymLabel = (p: { id?: unknown; name?: unknown } | null | undefined): string =>
  (p && String(p.name || '').trim()) || t('My gym')

// What the top-level field holds, ready to compare (absent bars = the built-in ones = {}).
const topOf = (S: GymState, k: string): Obj => norm(S[k])
function setTop(S: GymState, k: string, v: Obj): void {
  // "Your bars" absent means the built-in bars (core/bar.ts); an empty map is written as absent.
  if (k === 'barDefaults' && !Object.keys(v).length) {
    delete S.barDefaults
    return
  }
  S[k] = v
}

// The same inventory as edited `now`: every entry that carries a stamp gets this one. Loading a
// gym is a choice made now, and a stale stamp would let the other gym's copy win a sync with it.
function restamp(k: string, v: Obj, now: number): Obj {
  if (!STAMPED.has(k)) return clone(v)
  const out: Obj = {}
  for (const [key, e] of Object.entries(v)) out[key] = isMap(e) && '_ts' in e ? { ...clone(e), _ts: now } : clone(e)
  return out
}

// Key by key, the entry edited last; a tie keeps the top-level one.
function newerByKey(top: Obj, prof: Obj): Obj {
  const out = { ...clone(prof), ...clone(top) }
  for (const k of Object.keys(prof)) if (k in top && stampOf(prof[k]) > stampOf(top[k])) out[k] = clone(prof[k])
  return out
}

// Settles the top-level copy with profile `p` (mutates both). `prev` is the state before this change.
function settle(S: GymState, p: EquipProfile, prev: GymState | null): void {
  for (const k of INV_KEYS) {
    const top = topOf(S, k),
      own = norm(p[k])
    if (same(top, own)) continue
    if (prev && !same(norm(prev[k]), top)) {
      p[k] = clone(top)
      continue
    }
    if (STAMPED.has(k)) {
      const m = newerByKey(top, own)
      if (!same(m, own)) p[k] = m
      if (!same(m, top)) setTop(S, k, clone(m))
      continue
    }
    p[k] = clone(top)
  }
}

function load(S: GymState, p: EquipProfile, now: number): void {
  for (const k of INV_KEYS) {
    const v = restamp(k, norm(p[k]), now)
    p[k] = v
    setTop(S, k, clone(v))
  }
}

// States already settled, so the next change can skip the work when it touched none of this.
const settled = new WeakSet<object>()

// Nothing an inventory hangs on changed since `prev`, which was settled already.
const quietSince = (S: GymState, prev: GymState | null): boolean =>
  !!prev &&
  settled.has(prev) &&
  S.equipProfiles === prev.equipProfiles &&
  S.activeEquipId === prev.activeEquipId &&
  S.invGym === prev.invGym &&
  INV_KEYS.every(k => S[k] === prev[k])

// Each gym gets its lists, and the top-level lists become the active gym's: loaded when the
// active gym changed, settled back into it when they were edited.
function syncGyms(S: GymState, prev: GymState | null, now: number): void {
  const before = S.equipProfiles
  const gyms = clone(list(before))
  const real = gyms.filter(isGym)
  // The migration copies the lists as they were before this change: one made in it (the first
  // edit after the update) is the active gym's alone, and settle hands it over below.
  const base = prev && typeof prev === 'object' ? prev : S
  for (const p of real) for (const k of INV_KEYS) if (!(k in p)) p[k] = clone(topOf(base, k))
  const A = real.find(p => p.id === S.activeEquipId) || null
  const owner = S.invGym != null ? real.find(p => p.id === S.invGym) || null : null
  if (A && S.invGym != null && S.invGym !== A.id) {
    if (owner) settle(S, owner, null)
    load(S, A, now)
    S.invGym = A.id
  } else if (A) {
    if (S.invGym !== A.id) S.invGym = A.id
    settle(S, A, prev)
  } else if (owner) {
    settle(S, owner, prev)
  }
  if (!same(gyms, before)) S.equipProfiles = gyms as EquipProfile[]
}

/**
 * Keeps the top-level inventories and the gyms' copies in step (see the top of this file), and
 * records on a running session which gym it is done at. Mutates `S`, a draft whose untouched fields
 * may still be `prev`'s own objects: it never writes into those, it replaces them. Returns S.
 */
export function syncGymInventory<T extends GymState | null | undefined>(
  S: T,
  prev: GymState | null = null,
  now: number = Date.now()
): T {
  if (!S || typeof S !== 'object') return S
  if (!quietSince(S, prev) && gymsOf(S).length) syncGyms(S, prev, now)
  tagSession(S)
  settled.add(S)
  return S
}

// A live session remembers the gym it is done at (`active.gym`), and so does the workout it is
// saved as (core/finish-workout.ts): its plate lines read that gym's plates when it is edited later.
// A past workout logged after the fact, or one being edited, keeps what it had.
function tagSession(S: GymState): void {
  const a = S.active
  if (!isMap(a) || a.editingWorkoutId || a.backfill || 'gym' in a) return
  const g = activeGym(S)
  if (!g) return
  S.active = { ...a, gym: { id: g.id, name: gymLabel(g) } }
}

/**
 * Makes gym `id` the active one: the current copy goes back to the gym it came from, the new gym's
 * comes in. Mutates S (inside an update). False when there is no such gym or it is active already.
 */
export function switchGym(S: GymState, id: string, now: number = Date.now()): boolean {
  const gyms = clone(list(S.equipProfiles)) as (EquipProfile | null)[]
  const to = gyms.find(p => p && p.id === id)
  if (!to) return false
  const fromId = S.invGym != null ? S.invGym : S.activeEquipId
  if (fromId === id && S.activeEquipId === id) return false
  const from = gyms.find(p => p && p.id === fromId)
  if (from)
    for (const k of INV_KEYS) {
      const top = topOf(S, k)
      if (!same(top, norm(from[k]))) from[k] = clone(top)
    }
  for (const k of INV_KEYS) if (!(k in to)) to[k] = clone(topOf(S, k))
  load(S, to, now)
  S.equipProfiles = gyms as EquipProfile[]
  S.activeEquipId = id
  S.invGym = id
  if (isMap(S.active) && !S.active.editingWorkoutId && !S.active.backfill)
    S.active = { ...S.active, gym: { id: to.id, name: gymLabel(to) } }
  return true
}

/**
 * Copies one inventory (`kind`, one of INV_KEYS) of gym `fromId` into the active one, for "Copy
 * from Home gym". With `exId`, only that exercise's machine stack. Mutates S; false when there is
 * nothing to copy.
 */
export function copyInventory(
  S: GymState,
  fromId: unknown,
  kind: string,
  { exId = null, now = Date.now() }: { exId?: string | null; now?: number } = {}
): boolean {
  const from = gymsOf(S).find(p => p.id === fromId)
  if (!from || !INV_KEYS.includes(kind)) return false
  if (exId != null) {
    const e = norm(from.stackWeights)[exId]
    const next = { ...topOf(S, 'stackWeights') }
    next[exId] = isMap(e) ? { ...clone(e), _ts: now } : { _ts: now }
    S.stackWeights = next as State['stackWeights']
    return true
  }
  setTop(S, kind, restamp(kind, norm(from[kind]), now))
  return true
}

/**
 * S as gym `gymId` has it: its inventories in place of the active one's. For reading only (the
 * editor of a saved workout loads plates from the gym it was done at). S itself when that is the
 * active gym, or the gym is gone.
 */
export function gymView<T extends GymState | null | undefined>(S: T, gymId: unknown): T {
  if (gymId == null || gymId === S?.activeEquipId) return S
  const g = gymsOf(S).find(p => p.id === gymId)
  if (!g) return S
  const out: Obj = { ...S }
  for (const k of INV_KEYS) if (k in g) out[k] = g[k]
  return out as T
}

/** Whether gym `id` holds a machine stack for exercise `exId` (for the stack editor's "Copy from"). */
export const gymHasStack = (S: GymState | null | undefined, id: unknown, exId: string): boolean => {
  const e = norm(gymsOf(S).find(p => p.id === id)?.stackWeights)[exId]
  return isMap(e) && Array.isArray(e.weights) && e.weights.length > 0
}

const tidy = (w: number): number => Math.round(w * 1000) / 1000
/**
 * After a switch mid-workout: every set not done yet moved onto what the new gym has, the heaviest
 * load at or under the planned one that its plates, dumbbells or the machine's stack make (the
 * drop-set grid, core/plates.ts dropGrid). Exercises that the inventory does not touch, sets already
 * done and exercises kept in a unit of their own stay as they are. Mutates S.active (a draft's);
 * returns how many sets moved.
 */
export function reRoundOpenSets(S: GymState | null | undefined): number {
  const a = S?.active
  if (!S || !isMap(a) || !Array.isArray(a.entries)) return 0
  let moved = 0
  let changed = false
  const entries = (a.entries as (Workout['entries'][number] | null)[]).map(e => {
    if (!e || !Array.isArray(e.sets)) return e
    const cfg: ExCfg = { ...(e.target || {}), id: e.id }
    if (modeOf(cfg) !== 'reps' || exConverted(S, e.id)) return e
    const grid = dropGrid(S, cfg)
    if (typeof grid !== 'function') return e
    const snap = (w: SetRow['w']): SetRow['w'] => {
      const v = Number(w)
      if (!(v > 0)) return w
      const n = tidy(Number(grid(v)))
      return Number.isFinite(n) && n > 0 ? n : w
    }
    let touched = false
    const move = (s: SetRow): SetRow => {
      if (!isMap(s)) return s
      if (s.sides && isMap(s.sides.L) && isMap(s.sides.R)) {
        if (s.sides.L.done || s.sides.R.done || s.done) return s
        const L = snap(s.sides.L.w),
          R = snap(s.sides.R.w),
          w = snap(s.w)
        if (L === s.sides.L.w && R === s.sides.R.w && w === s.w) return s
        touched = true
        return { ...s, w, sides: { ...s.sides, L: { ...s.sides.L, w: L }, R: { ...s.sides.R, w: R } } }
      }
      if (s.done === true) return s
      const w = snap(s.w)
      if (w === s.w) return s
      touched = true
      return { ...s, w }
    }
    const sets = e.sets.map(move)
    moved += sets.filter((s, i) => s !== e.sets[i]).length
    // The optional set of an easy session waits outside the rows (core/easy-session.ts).
    // Its other sets' planned weights too, also when no set itself has to move.
    const lighter = e.optional?.lighter?.map(x => ({ w: Number(snap(x.w)), from: Number(snap(x.from)) }))
    const optional = e.optional
      ? { ...e.optional, sets: e.optional.sets.map(move), ...(lighter ? { lighter } : {}) }
      : null
    touched ||= !!lighter?.some((x, i) => x.w !== e.optional?.lighter?.[i]?.w || x.from !== e.optional.lighter[i]?.from)
    changed ||= touched
    return touched ? { ...e, sets, ...(optional ? { optional } : {}) } : e
  })
  if (changed) S.active = { ...a, entries: entries as Workout['entries'] }
  return moved
}

/** The gym a saved workout was done at, by name, or null (one from before 1.4.4, or no gyms). */
export const workoutGymName = (w: { gym?: unknown } | null | undefined): string | null =>
  (isMap(w?.gym) && String(w.gym.name || '').trim()) || null

/**
 * Where History says a saved workout was done (thanks @lodepav, whose #1097 had the idea):
 * only with two gyms or more, since with one the line would say nothing. A gym renamed since goes
 * by its name now; one deleted since by the name the workout kept. Null otherwise.
 */
export function workoutGymLabel(
  S: GymState | null | undefined,
  w: { gym?: unknown } | null | undefined
): string | null {
  const gyms = gymsOf(S)
  const gym = w?.gym
  if (gyms.length < 2 || !isMap(gym) || gym.id == null) return null
  const now = gyms.find(g => g.id === gym.id)

  return now ? gymLabel(now) : workoutGymName(w)
}

/**
 * The state the workout screen loads plates from: a saved workout being edited reads the gym it was
 * done at, so its plate lines say what was on the bar there; a live session reads the active gym.
 */
export const sessionGymView = <T extends GymState | null | undefined>(S: T): T =>
  S?.active?.editingWorkoutId && isMap(S.active.gym) ? gymView(S, S.active.gym.id) : S
