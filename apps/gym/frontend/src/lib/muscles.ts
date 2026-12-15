// Which muscles an exercise trains, and how hard — the data behind every muscle map.
//
// The exercise dataset names muscles in free text and is not consistent about it:
// "quads" and "quadriceps" are the same thing, so are "lats" and "latissimus dorsi", "core"
// and "abdominals". Every spelling collapses onto the muscles the body map can draw, via
// ALIAS below. Anything genuinely undrawable (hands, ankles, "cardiovascular system") maps
// to null and is dropped rather than guessed at.
//
// Since 1.4.5 the shoulder is three heads (front, side, rear delts, #638) and the lats are
// their own muscle, apart from the upper back. The catalogue names the head of every exercise.
// A plain "shoulders" (a custom exercise, an older plan, a muscle snapshot from before) is still
// a shoulder: it is the generic `deltoids`, shown as "Shoulders" and credited to all three
// heads, the front most (GENERIC). And "Lats & upper back" was one muscle before: a custom
// exercise or snapshot saved before the split (no `mv: 2`) that names it gets both (LEGACY).

import { isWarmupRow, isSideSet } from './workout-model.ts'
import { EXIDX, smOf, isBuiltinEx } from './exercises.ts'
import { todayISO, weekKey, MONDAY } from './format.ts'
import { queueOf } from './queue.ts'
import { sequenceOf, REST } from './rotation.ts'
import { weekTargetOf } from './week-left.ts'
import { workoutAt } from './history.ts'
import type { Entry, Routine, SetRow, State, Workout } from '../types/model.ts'

/** A number per muscle slug: effective sets, weights or shade levels. */
export type PerMuscle = Record<string, number>
/** Exercise-like muscle metadata: a catalogue or custom exercise, or a logged snapshot of one. */
type Meta = Record<string, unknown>
const isMeta = (v: unknown): v is Meta => !!v && typeof v === 'object'
/** One exercise's planned or done sets, for loadOf. */
export interface LoadItem {
  id?: string
  sets?: number
  ex?: unknown
  exercise?: unknown
  [key: string]: unknown
}
export interface LevelRule {
  at: number
  level: number
  exclusive?: boolean
}

// The muscles a map can shade, in head-to-toe order — also the order of any list
// built from them, so "what am I neglecting" reads top-down like a body.
export const MUSCLES: readonly string[] = [
  'trapezius',
  'front-delts',
  'side-delts',
  'rear-delts',
  'chest',
  'lats',
  'upper-back',
  'serratus',
  'biceps',
  'triceps',
  'forearm',
  'abs',
  'obliques',
  'lower-back',
  'gluteal',
  'quadriceps',
  'hamstring',
  'adductors',
  'hip-flexors',
  'calves',
  'tibialis'
]

// A picked list in the map's own order rather than the order the chips were tapped in — two
// people building the same exercise get the same exercise. Unknown names keep their place at the end.
export const inMuscleOrder = (list: readonly string[] | null | undefined): string[] => {
  // A generic shoulder sorts where its first head does.
  const at = (m: string): number => {
    const g = GENERIC[m]
    const i = MUSCLES.indexOf(g ? Object.keys(g)[0]! : m)
    return i < 0 ? MUSCLES.length : i
  }
  return [...(list || [])].sort((a, b) => at(a) - at(b))
}

// A muscle name that stands for several of the map's muscles, with each one's share. Only the
// shoulder: a generic shoulder exercise is mostly pressing, so the front head leads.
export const GENERIC: Readonly<Record<string, Readonly<PerMuscle> | undefined>> = Object.freeze({
  deltoids: Object.freeze({ 'front-delts': 1, 'side-delts': 0.6, 'rear-delts': 0.4 })
})
/** The map's muscles a slug stands for: itself, or a generic one's heads. */
export const expandSlug = (slug: string | null | undefined): string[] => {
  const g = slug ? GENERIC[slug] : undefined
  return g ? Object.keys(g) : slug ? [slug] : []
}
// What a slug meant before the 1.4.5 split, for data saved before it (no `mv: 2`).
const LEGACY: Record<string, string[] | undefined> = { 'upper-back': ['lats', 'upper-back'] }
/** The muscle-model version written on custom exercises and snapshots since the split. */
export const MUSCLE_MODEL = 2
// A catalogue exercise is always the current model, also as a copy of its row (a spread of
// EXIDX[id]); only a custom exercise, a plan file's or a history snapshot can be older.
const isCatalogueCopy = (ex: Meta): boolean =>
  !ex.custom && !ex.muscleWeights && typeof ex.id === 'string' && !!ex.id && !!EXIDX[ex.id] && isBuiltinEx(EXIDX[ex.id])
const isLegacy = (ex: unknown): boolean =>
  isMeta(ex) && ex.mv !== MUSCLE_MODEL && !isBuiltinEx(ex) && !isCatalogueCopy(ex)
/** A slug's weight in a weights map: a generic one counts as its strongest head. */
export function slugWeight(
  weights: Readonly<Record<string, number | undefined>> | null | undefined,
  slug: string
): number {
  if (!weights) return 0
  const g = GENERIC[slug]
  if (g) return Math.max(0, ...Object.keys(g).map(h => weights[h] || 0))
  return weights[slug] || 0
}

// Drawn as the silhouette, never shaded: they carry no training load.
export const INERT: readonly string[] = ['head', 'hair', 'neck', 'hands', 'feet', 'knees', 'ankles']

// English display names; these strings are the i18n keys (see lib/i18n.ts). The packs know
// the cardio pseudo-muscle only under the dataset's own lowercase spelling, and every place
// that shows it capitalises with CSS — a capitalised key here rendered English everywhere.
export const MUSCLE_NAME: Record<string, string> = {
  trapezius: 'Traps',
  deltoids: 'Shoulders',
  'front-delts': 'Front delts',
  'side-delts': 'Side delts',
  'rear-delts': 'Rear delts',
  chest: 'Chest',
  lats: 'Lats',
  'upper-back': 'Upper back',
  serratus: 'Serratus',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearm: 'Forearms',
  abs: 'Abs',
  obliques: 'Obliques',
  'lower-back': 'Lower back',
  gluteal: 'Glutes',
  quadriceps: 'Quads',
  hamstring: 'Hamstrings',
  adductors: 'Adductors',
  'hip-flexors': 'Hip flexors',
  calves: 'Calves',
  tibialis: 'Shins',
  'cardiovascular system': 'cardiovascular system'
}

// Every spelling that occurs in the dataset's `tg` and `sm` fields. null = not drawable.
const ALIAS: Record<string, string | null> = {
  // primaries
  abs: 'abs',
  pectorals: 'chest',
  biceps: 'biceps',
  glutes: 'gluteal',
  delts: 'deltoids',
  'front delts': 'front-delts',
  'side delts': 'side-delts',
  'rear delts': 'rear-delts',
  triceps: 'triceps',
  'upper back': 'upper-back',
  lats: 'lats',
  calves: 'calves',
  quads: 'quadriceps',
  forearms: 'forearm',
  hamstrings: 'hamstring',
  spine: 'lower-back',
  traps: 'trapezius',
  adductors: 'adductors',
  'serratus anterior': 'serratus',
  abductors: 'gluteal',
  'levator scapulae': 'trapezius',
  'cardiovascular system': 'cardiovascular system',
  // secondaries
  shoulders: 'deltoids',
  deltoids: 'deltoids',
  'rear deltoids': 'rear-delts',
  // The cuff's visible, trainable part is at the back of the shoulder (external rotation).
  'rotator cuff': 'rear-delts',
  quadriceps: 'quadriceps',
  core: 'abs',
  abdominals: 'abs',
  'lower abs': 'abs',
  chest: 'chest',
  'upper chest': 'chest',
  'hip flexors': 'hip-flexors',
  obliques: 'obliques',
  'lower back': 'lower-back',
  rhomboids: 'upper-back',
  trapezius: 'trapezius',
  back: 'upper-back',
  'latissimus dorsi': 'lats',
  brachialis: 'biceps',
  soleus: 'calves',
  shins: 'tibialis',
  wrists: 'forearm',
  'wrist flexors': 'forearm',
  'wrist extensors': 'forearm',
  'grip muscles': 'forearm',
  groin: 'adductors',
  'inner thighs': 'adductors',
  ankles: null,
  feet: null,
  hands: null,
  'ankle stabilizers': null,
  sternocleidomastoid: null
}

// Custom exercises carry only a body part, so they fall back to it. Weights inside a
// group sum to 1 — "upper legs" spreads over three muscles rather than counting triple.
const BY_BODYPART: Record<string, PerMuscle> = {
  chest: { chest: 1 },
  back: { lats: 0.4, 'upper-back': 0.4, 'lower-back': 0.2 },
  shoulders: { 'front-delts': 0.4, 'side-delts': 0.4, 'rear-delts': 0.2 },
  'upper arms': { biceps: 0.5, triceps: 0.5 },
  'lower arms': { forearm: 1 },
  waist: { abs: 0.7, obliques: 0.3 },
  'upper legs': { quadriceps: 0.4, hamstring: 0.35, gluteal: 0.25 },
  'lower legs': { calves: 0.8, tibialis: 0.2 },
  neck: { trapezius: 1 },
  'full body': { chest: 0.2, lats: 0.1, 'upper-back': 0.1, gluteal: 0.2, quadriceps: 0.2, hamstring: 0.1, abs: 0.1 },
  cardio: {}
}

const SECONDARY = 0.4 // a supporting muscle counts this much against a primary

const arrayOf = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value == null || value === '' ? [] : [value]

function firstPresent(object: unknown, keys: readonly string[]): unknown {
  if (!object || typeof object !== 'object') return null
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(object, key)) return (object as Meta)[key]
  }
  return null
}

// Completed history entries may retain a nested snapshot after their custom exercise is
// deleted from the profile catalogue. Prefer that snapshot when the outer entry has no muscle
// metadata of its own, while keeping direct/legacy entry fields authoritative when present.
function metadataOf(ex: unknown): unknown {
  if (!isMeta(ex)) return ex
  const DIRECT_KEYS = [
    'muscleGroups',
    'muscles',
    'targetMuscles',
    'muscleWeights',
    'primaries',
    'primaryMuscles',
    'primary',
    'secondaries',
    'secondaryMuscles',
    'secondary'
  ]
  const hasDirect =
    DIRECT_KEYS.some(key => Object.prototype.hasOwnProperty.call(ex, key)) ||
    [ex.tg, ex.mg, ...arrayOf(ex.sm)].some(value => value != null && value !== '')
  return !hasDirect && isMeta(ex.muscleSnapshot) && !Array.isArray(ex.muscleSnapshot) ? ex.muscleSnapshot : ex
}

function explicitPartsOf(ex: unknown): { primary: unknown[]; secondary: unknown[] } | null {
  if (!isMeta(ex)) return null
  const primary = firstPresent(ex, ['primaries', 'primaryMuscles', 'primary'])
  const secondary = firstPresent(ex, ['secondaries', 'secondaryMuscles', 'secondary'])
  if (primary !== null || secondary !== null)
    return {
      primary: arrayOf(primary),
      secondary: arrayOf(secondary)
    }
  return null
}

function explicitGroupsOf(ex: unknown): unknown[] | null {
  if (!isMeta(ex)) return null
  if (Object.prototype.hasOwnProperty.call(ex, 'muscleGroups')) {
    const groups = arrayOf(ex.muscleGroups)
    return groups.length ? groups : null
  }
  if (Object.prototype.hasOwnProperty.call(ex, 'muscles')) {
    const groups = arrayOf(ex.muscles)
    return groups.length ? groups : null
  }
  if (Object.prototype.hasOwnProperty.call(ex, 'targetMuscles')) {
    const groups = arrayOf(ex.targetMuscles)
    return groups.length ? groups : null
  }
  return null
}

/** True only when the catalogue explicitly supplied muscle groups, not a body-part fallback. */
export function hasExplicitMuscleMetadata(entry: unknown): boolean {
  const ex = metadataOf(entry)
  if (!isMeta(ex)) return false
  const parts = explicitPartsOf(ex)
  if (parts && [...parts.primary, ...parts.secondary].some(value => canonicalMuscle(value))) return true
  const groups = explicitGroupsOf(ex)
  if (groups && groups.some(value => canonicalMuscle(value))) return true
  return [ex.tg, ex.mg, ...arrayOf(smOf(ex))].some(value => canonicalMuscle(value))
}

export function canonicalMuscle(value: unknown): string | null {
  const name = String(value || '')
    .toLowerCase()
    .trim()
  if (MUSCLES.includes(name) || GENERIC[name]) return name
  return ALIAS[name] || null
}

// `legacy`: the values come from before the split, so "Lats & upper back" is both again.
function canonicalUnique(values: readonly unknown[] | null | undefined, legacy: boolean = false): string[] {
  const out: string[] = []
  for (const value of values || []) {
    const slug = canonicalMuscle(value)
    const old = legacy && slug ? LEGACY[slug] : undefined
    for (const s of old ?? [slug]) if (s && !out.includes(s)) out.push(s)
  }
  return out
}

/** Canonical unique muscle groups, accepting new primary/secondary arrays and legacy fields. */
export function muscleGroupsOf(entry: unknown): string[] {
  const raw = metadataOf(entry)
  const ex = isMeta(raw) ? raw : null
  const parts = explicitPartsOf(ex)
  const explicit = explicitGroupsOf(ex)
  const useParts = parts && [...parts.primary, ...parts.secondary].some(value => canonicalMuscle(value))
  const source =
    useParts && parts ? [...parts.primary, ...parts.secondary] : explicit || [ex?.tg, ex?.mg, ...arrayOf(smOf(ex))]
  const out = canonicalUnique(source, isLegacy(ex))
  if (!out.length && !useParts) {
    canonicalUnique(Object.keys(BY_BODYPART[String(ex?.bp)] || {})).forEach(slug => out.push(slug))
  }
  return out
}

/** True when any requested group matches; an empty request is an intentionally unfiltered query. */
export function matchesMuscleGroups(ex: unknown, requested: unknown): boolean {
  const wanted = arrayOf(requested)
    .map(canonicalMuscle)
    .filter((g): g is string => !!g)
  if (!wanted.length) return true
  // A generic shoulder matches every head and each head matches a generic shoulder.
  const groups = new Set(muscleGroupsOf(ex).flatMap(g => [g, ...expandSlug(g)]))
  return wanted.some(group => expandSlug(group).some(g => groups.has(g)) || groups.has(group))
}

// Fatigue, strength and the balance map ask for the muscles of every entry of every workout on
// each Stats render. A catalogue exercise always answers the same, so its answer is kept (and
// handed out as a copy, since callers are free to change what they get).
const builtinWeights = new WeakMap<object, PerMuscle>()
const builtinMuscles = new WeakMap<object, PerMuscle>()

/** Complete muscle-weight metadata, including explicit zero-credit associations. */
export function muscleWeightsOf(ex: unknown): PerMuscle {
  if (!isMeta(ex)) return {}
  if (isBuiltinEx(ex)) {
    let w = builtinWeights.get(ex)
    if (!w) builtinWeights.set(ex, (w = weightsOf(ex)))
    return { ...w }
  }
  return weightsOf(ex)
}

function weightsOf(ex: Meta): PerMuscle {
  const sourceEx = metadataOf(ex)
  if (sourceEx !== ex) return muscleWeightsOf(sourceEx)
  const legacy = isLegacy(ex)
  if (isMeta(ex.muscleWeights) && !Array.isArray(ex.muscleWeights)) {
    const snapshot: PerMuscle = {}
    const put = (slug: string, weight: number) => {
      snapshot[slug] = Math.max(snapshot[slug] ?? 0, weight)
    }
    for (const [key, value] of Object.entries(ex.muscleWeights)) {
      const weight = Number(value)
      if (!Number.isFinite(weight) || weight < 0 || weight > 1) continue
      const g = GENERIC[key],
        old = legacy ? LEGACY[key] : undefined
      if (g) for (const [head, f] of Object.entries(g)) put(head, Math.round(weight * f * 100) / 100)
      else if (old) old.forEach(slug => put(slug, weight))
      else if (MUSCLES.includes(key)) put(key, weight)
    }
    if (Object.keys(snapshot).length) return snapshot
  }
  const out: PerMuscle = {}
  const put = (slug: string, w: number) => {
    out[slug] = Math.max(out[slug] || 0, w)
  }
  const add = (name: unknown, w: number) => {
    const slug = canonicalMuscle(name)
    if (!slug) return
    const g = GENERIC[slug],
      old = legacy ? LEGACY[slug] : undefined
    if (g) for (const [head, f] of Object.entries(g)) put(head, Math.round(w * f * 100) / 100)
    else if (old) old.forEach(s => put(s, w))
    else put(slug, w)
  }
  const parts = explicitPartsOf(ex)
  const explicit = explicitGroupsOf(ex)
  const useParts = parts && [...parts.primary, ...parts.secondary].some(value => canonicalMuscle(value))
  if (useParts && parts) {
    parts.primary.forEach(m => add(m, 1))
    parts.secondary.forEach(m => add(m, SECONDARY))
  } else if (explicit) explicit.forEach(m => add(m, 1))
  else {
    add(ex.tg, 1)
    add(ex.mg, SECONDARY)
    arrayOf(smOf(ex)).forEach(m => add(m, SECONDARY))
  }
  // Nothing recognised (custom exercises, or a target we don't draw) — use the body part.
  if (!Object.keys(out).length) Object.assign(out, BY_BODYPART[String(ex.bp)] || {})
  return out
}

/** Muscles one exercise trains: positive effective stimulus only. */
export function musclesOf(ex: unknown): PerMuscle {
  if (isMeta(ex) && isBuiltinEx(ex)) {
    let m = builtinMuscles.get(ex)
    if (!m) builtinMuscles.set(ex, (m = positiveOf(muscleWeightsOf(ex))))
    return { ...m }
  }
  return positiveOf(muscleWeightsOf(ex))
}
const positiveOf = (weights: PerMuscle): PerMuscle =>
  Object.fromEntries(Object.entries(weights).filter(([, weight]) => weight > 0))

/** Snapshot display and weighted muscle metadata into a completed history entry. */
export function exerciseMuscleSnapshot(ex: unknown): Meta {
  if (!isMeta(ex)) return {}
  const out: Meta = { mv: MUSCLE_MODEL }
  if (ex.n != null) out.n = ex.n
  if (ex.bp != null) out.bp = ex.bp
  const weights = muscleWeightsOf(ex)
  if (Object.keys(weights).length) out.muscleWeights = { ...weights }
  const parts = explicitPartsOf(ex)
  if (parts) {
    const primaries = canonicalUnique(parts.primary, isLegacy(ex))
    const secondaries = canonicalUnique(parts.secondary, isLegacy(ex)).filter(slug => !primaries.includes(slug))
    if (primaries.length) out.primaries = primaries
    if (secondaries.length) out.secondaries = secondaries
  }
  if (hasExplicitMuscleMetadata(ex)) out.muscleGroups = [...muscleGroupsOf(ex)]
  // The model version only says something next to something it describes.
  return Object.keys(out).length > 1 ? out : {}
}

/**
 * Training load per muscle, in "effective sets".
 * `items` is [{ id, sets }] — sets being a count, so a 4×8 bench press weighs four
 * times a single set. Volume in kg is deliberately not used: 100 kg of leg press
 * against 12 kg of lateral raise says nothing about which muscle worked harder.
 */
export function loadOf(items: readonly (LoadItem | null | undefined)[]): PerMuscle {
  const load: PerMuscle = {}
  items.forEach(item => {
    const { id, sets } = item || {}
    if (!item || !sets) return
    const historical = item.ex || item.exercise
    const source =
      isMeta(historical) && historical.muscleWeights
        ? historical
        : (id != null ? EXIDX[id] : undefined) || historical || item
    const m = musclesOf(source)
    for (const [slug, v] of Object.entries(m)) load[slug] = (load[slug] || 0) + v * sets
  })
  return load
}

/**
 * Load for finished workouts (only sets actually ticked off count). `pick` narrows that
 * further — the map can then answer "where did the *hard* sets go", which is a different
 * question from where the sets went: a muscle can lead on volume and still never be trained
 * near failure.
 */
// A one-arm or one-leg set is one set for the muscle, both sides done; with only one side ticked
// it is half of one (a per-side row is `done` only once both are).
const setShare = (s: SetRow): number =>
  isSideSet(s) ? ((s.sides.L?.done ? 1 : 0) + (s.sides.R?.done ? 1 : 0)) / 2 : s.done ? 1 : 0
export const loadOfWorkouts = (
  workouts: readonly Pick<Workout, 'entries'>[] | null | undefined,
  pick?: ((s: SetRow) => boolean) | null
): PerMuscle =>
  loadOf(
    (workouts || []).flatMap(w =>
      (w.entries || []).map(e => ({
        id: e.id,
        ex: e.exercise || e,
        sets: (e.sets || []).reduce((n, s) => (s && !isWarmupRow(s) && (!pick || pick(s)) ? n + setShare(s) : n), 0)
      }))
    )
  )

/**
 * Workouts in one existing Muscle balance range, with time injected for deterministic tests.
 *
 * The 7-day range is "this week", not "the last seven days", so it moves with the profile's
 * first weekday — the caller passes it since this takes workouts rather than the whole state.
 */
export function muscleBalanceWindow<W extends Pick<Workout, 'd' | 'start'>>(
  workouts: readonly W[] | null | undefined,
  win: number,
  now: number = Date.now(),
  today: string = todayISO(),
  ws: number = MONDAY
): W[] {
  return (workouts || []).filter(workout =>
    win === 0
      ? true
      : win === 7
        ? weekKey(workout.d, ws) === weekKey(today, ws)
        : workoutAt(workout) > now - win * 86400000
  )
}

/** Load a routine *would* produce, from its planned set counts. */
export const loadOfRoutine = (
  routine: Pick<Routine, 'ex'> | null | undefined,
  exercises: Record<string, unknown> = {}
): PerMuscle => loadOf((routine?.ex || []).map(c => ({ id: c.id, ex: exercises[c.id] || c, sets: c.sets || 1 })))

/**
 * A running session's muscles (#670): `done` from the sets ticked so far, `planned` from every
 * working set on the screen, done or not. Warm-ups count for neither, as in the finished
 * workout's map, so a session that is all ticked shades exactly like its summary.
 */
export function sessionLoad(entries: readonly Entry[] | null | undefined): { done: PerMuscle; planned: PerMuscle } {
  const of = (pick: (s: SetRow) => number) =>
    loadOf(
      (entries || []).map(e => ({
        id: e.id,
        ex: e.exercise || e,
        sets: (e.sets || []).reduce((n, s) => (s && !isWarmupRow(s) ? n + pick(s) : n), 0)
      }))
    )
  // Counted as the finished workout counts them (setShare), so a session all ticked shades the same.
  return { done: of(setShare), planned: of(() => 1) }
}

/**
 * Shade steps for the live session map. A muscle still to come gets the faintest step (l1); one
 * already worked jumps to l3, so the first set reads as "done" even on a 30px body, and to the
 * full accent (l4) once it has half as many sets as the session's busiest muscle will.
 */
export function sessionLevels({
  done,
  planned
}: {
  done: Readonly<Record<string, number | undefined>>
  planned: Readonly<Record<string, number | undefined>>
}): PerMuscle {
  const max = Math.max(0, ...MUSCLES.map(m => planned[m] || 0), ...MUSCLES.map(m => done[m] || 0))
  const lv: PerMuscle = {}
  MUSCLES.forEach(m => {
    const d = done[m] || 0
    lv[m] = d > 0 ? (d * 2 >= max ? 4 : 3) : (planned[m] || 0) > 0 ? 1 : 0
  })
  return lv
}

/**
 * Effective sets programmed by the live recurring week; overrides and history are not plans.
 * A floating week or rotation (S.queue, lib/queue.ts) is the plan too: each of its sessions once,
 * beside your own weekday routines — the same split the Home streak card tallies (weekTally).
 *
 * Your own rotation with a weekly target (Settings, Workouts per week, lib/week-left.ts) is a loop,
 * not a week (#1249): one turn of it, repeats counted, is scaled to the sessions a week holds.
 * A loop of 6 sessions at 4 a week plans 4/6 of the loop's sets. With no target a loop has no week
 * to scale to, and it counts as before.
 */
export function loadOfWeeklyPlan(S: State | null | undefined): PerMuscle {
  const routines = new Map((S?.routines || []).map(routine => [routine.id, routine]))
  const exercises = Object.fromEntries((S?.customEx || []).map(exercise => [exercise.id, exercise]))
  const q = S ? queueOf(S) : null
  const target = weekTargetOf(S)
  if (S && q && target && S.rotation && q.rotationId === S.rotation.id) {
    const sessions = sequenceOf(S).filter(id => id !== REST)
    if (sessions.length) {
      const load: PerMuscle = {}
      for (const id of sessions) {
        for (const [slug, sets] of Object.entries(loadOfRoutine(routines.get(id), exercises))) {
          load[slug] = (load[slug] || 0) + (sets * target) / sessions.length
        }
      }
      return load
    }
  }
  const queued = new Set<string>(q ? q.ids || [] : [])
  const ids = [
    ...Object.values(S?.week || {})
      .flatMap(value => ([] as string[]).concat(value || []))
      .filter(id => !queued.has(id)),
    ...(q ? q.ids : [])
  ]
  const load: PerMuscle = {}
  for (const id of ids) {
    const routine = routines.get(id)
    if (!routine) continue
    for (const [slug, sets] of Object.entries(loadOfRoutine(routine, exercises))) {
      load[slug] = (load[slug] || 0) + sets
    }
  }
  return load
}

/**
 * Shade buckets 0–4 per muscle.
 *
 * With no `thresholds`, levels remain relative to the hardest-worked muscle in the same
 * window. This is the original balance-map behavior. When `thresholds` is supplied, levels
 * use an absolute scale instead: it is an ordered array of `{ at, level, exclusive? }` rules,
 * and the last matching rule wins. An exclusive rule matches values strictly greater than
 * `at`; otherwise the boundary is inclusive. Values below the first matching rule are l0.
 * Absolute rules let recovery views keep fixed semantic bands instead of renormalizing to the
 * strongest muscle on screen.
 */
export function levelsOf(
  load: Readonly<Record<string, number | undefined>>,
  thresholds?: readonly LevelRule[] | null
): PerMuscle {
  if (thresholds) {
    const lv: PerMuscle = {}
    MUSCLES.forEach(m => {
      const value = Number(load[m] || 0)
      let level = 0
      for (const rule of thresholds) {
        const matches = rule.exclusive ? value > rule.at : value >= rule.at
        if (matches) level = Math.max(0, Math.min(4, rule.level))
      }
      lv[m] = level
    })
    return lv
  }

  const max = Math.max(0, ...MUSCLES.map(m => load[m] || 0))
  const lv: PerMuscle = {}
  MUSCLES.forEach(m => {
    const v = load[m] || 0
    lv[m] = !v ? 0 : max <= 0 ? 0 : Math.max(1, Math.min(4, Math.ceil((v / max) * 4)))
  })
  return lv
}

/** Muscles sorted hardest-worked first; untrained ones last, in body order. */
export function rankOf(load: Readonly<Record<string, number | undefined>>): { worked: string[]; missed: string[] } {
  const worked = MUSCLES.filter(m => (load[m] || 0) > 0).sort(
    (a, b) => (load[b] || 0) - (load[a] || 0) || MUSCLES.indexOf(a) - MUSCLES.indexOf(b)
  )
  const missed = MUSCLES.filter(m => !((load[m] || 0) > 0))
  return { worked, missed }
}
