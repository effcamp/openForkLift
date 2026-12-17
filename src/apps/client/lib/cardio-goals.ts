// Weekly cardio goals (1.4.5, owner): as many as the profile wants, each one an activity and a unit.
//
//   S.cardioGoals = [{ kind: 'any' | 'run' | 'ride' | …, unit: 'min' | 'km' | 'n', v }, …]
//
// `v` is minutes, kilometres (always km, swimming too: the sheet shows m or yd) or sessions a week.
// One goal per kind and unit; the first one is the big one on the card.
//
// The "any cardio, minutes" goal is still S.cardioGoal, the number it was before 1.4.5, so a profile
// that set 150 keeps it and an older app on another device keeps reading and writing it. The list
// holds where that goal sits, the number lives in cardioGoal: set there, it shows; 0 there, it is
// gone. withCardioGoals writes both every time.
//
// What counts for an activity: a cardio exercise by its name (the catalogue's or your own) and its
// equipment, and an activity (lib/activities.ts: Health, Strava through Health, an import, by hand)
// by its sport. Everything that is cardio counts for "any". Pure, from the profile.
import { isWarmupRow } from '@forklift/core/workout-model'
import { doneUnits, workoutDay } from '@forklift/core/history'
import { EXIDX, isCardio, exerciseOf } from '@forklift/core/exercises'
import { kindOfName } from '@forklift/core/cardio-kind'
export { kindOfName }
import { activitiesOf } from './activities.ts'
import { distanceKmOf, distUnitOf } from '@forklift/core/distance'
import { weekKey, weekStartOf, todayISO, isoOf } from '@forklift/core/format'
import type { Entry, Exercise, SetRow, State } from '@forklift/core/model'

type Profile = Partial<State> | null | undefined
/** A weekly goal: an activity ('any', 'run', …), a unit ('min', 'km', 'n') and the stored amount. */
export interface CardioGoal {
  kind: string
  unit: string
  v: number
}
/** One kind's sums for a week: minutes, kilometres and sessions. */
export interface CardioSum {
  min: number
  km: number
  n: number
}
/** One week's cardio sums, by kind (cardioWeekTotals). */
export interface CardioWeek {
  week: string
  by: Record<string, CardioSum | undefined>
}

const workRows = (e: Pick<Entry, 'sets'> | null | undefined): SetRow[] =>
  (Array.isArray(e?.sets) ? e.sets : []).filter(s => s && !isWarmupRow(s))
const isRope = (id: string | undefined): boolean => {
  const ex = id == null ? undefined : EXIDX[id]
  return !!ex && kindOfName(ex.n, ex.eq) === 'rope'
}

/** The minutes of cardio a logged exercise holds: timed work rows, or a cardio move's seconds. */
export function cardioMinOf(e: Pick<Entry, 'id' | 'sets'> | null | undefined): number {
  const cardio = isCardio(e?.id) || isRope(e?.id)
  let m = 0
  for (const s of workRows(e)) {
    if (!doneUnits(s)) continue
    if (Number(s.min) > 0) m += Number(s.min)
    else if (cardio && Number(s.sec) > 0) m += Number(s.sec) / 60
  }
  return m
}

export const CARDIO_KINDS: readonly string[] = [
  'any',
  'run',
  'ride',
  'swim',
  'walk',
  'hike',
  'row',
  'elliptical',
  'stairs',
  'rope',
  'ski'
]
export const KIND_LABEL: Record<string, string> = {
  any: 'Any cardio',
  run: 'Run',
  ride: 'Ride',
  swim: 'Swim',
  walk: 'Walk',
  hike: 'Hike',
  row: 'Rowing',
  elliptical: 'Elliptical',
  stairs: 'Stair climber',
  rope: 'Jump rope',
  ski: 'Skiing'
}
export const KIND_ICON: Record<string, string> = {
  any: 'heart',
  run: 'figureRun',
  ride: 'bike',
  swim: 'swim',
  walk: 'person',
  hike: 'tree',
  row: 'arm',
  elliptical: 'machine',
  stairs: 'stairs',
  rope: 'timer',
  ski: 'snowflake'
}
export const GOAL_UNITS: readonly string[] = ['min', 'km', 'n']
// A distance means nothing summed over a swim and a ride, or for stairs and a rope.
const NO_DISTANCE = new Set(['any', 'stairs', 'rope'])
export const unitsOf = (kind: string): readonly string[] => (NO_DISTANCE.has(kind) ? ['min', 'n'] : GOAL_UNITS)
export const GOAL_MAX: Record<string, number> = { min: 3000, km: 2000, n: 50 }
export const GOALS_MAX = 12
// What health advice keeps naming, and the first number the sheet offers.
export const SUGGESTED_MIN = 150

/* ---------------------------------------------------------------- activity ---- */

// A name to a kind lives in core/cardio-kind.ts (a leaf, so core/history.ts can ask it too).
const exOf = (S: Profile, id: string | undefined): Exercise | null =>
  (Array.isArray(S?.customEx) ? S.customEx.find(c => c && c.id === id) : null) || exerciseOf(id) || null

/** The kind a logged entry is, from its exercise: null when it is not one of the kinds. */
export function kindOfEntry(e: Pick<Entry, 'id'> | null | undefined, S: Profile): string | null {
  const ex = exOf(S, e?.id)
  return ex ? kindOfName(ex.n || ex.name || ex._name, ex.eq) : null
}

// Sport from lib/activities.ts. Any sport that keeps you moving is cardio; yoga, climbing and
// "other" are not counted at all.
const SPORT_KIND: Record<string, string> = {
  run: 'run',
  ride: 'ride',
  swim: 'swim',
  hike: 'hike',
  row: 'row',
  ski: 'ski',
  football: 'any',
  racket: 'any',
  ball: 'any',
  dance: 'any',
  fight: 'any'
}
export const kindOfSport = (sport: string): string | null => SPORT_KIND[sport] || null

/** One entry's cardio: { min, km }, both 0 for an entry that is no cardio. */
export function entryCardio(e: Pick<Entry, 'id' | 'sets'> | null | undefined): { min: number; km: number } {
  const cardio = isCardio(e?.id)
  let km = 0
  for (const s of Array.isArray(e?.sets) ? e.sets : []) {
    if (!s || isWarmupRow(s) || !doneUnits(s)) continue
    km += distanceKmOf(s)
    if (cardio && !(Number(s.km) > 0) && Number(s.m) > 0) km += Number(s.m) / 1000
  }
  return { min: cardioMinOf(e), km }
}

/* ---------------------------------------------------------------- the sums ---- */

const blank = (): CardioSum => ({ min: 0, km: 0, n: 0 })

/**
 * Per week, oldest first, `weeks` of them ending with the current one (the profile's first day of
 * the week): [{ week, by: { any: { min, km, n }, run: {…}, … } }]. `n` counts sessions: a workout
 * with one of the kind in it, or an activity.
 */
export function cardioWeekTotals(
  S: Profile,
  { weeks = 8, today = todayISO() }: { weeks?: number; today?: string } = {}
): CardioWeek[] {
  const ws = weekStartOf(S)
  const keys = weekKeysTo(weekKey(today, ws), weeks)
  const per = new Map<string, CardioWeek['by']>(keys.map(k => [k, {}]))
  addWorkoutCardio(S, per, ws)
  addActivities(S, per, ws)
  return keys.map(week => ({ week, by: per.get(week) ?? {} }))
}

// The first days of the `weeks` weeks up to the one starting `now`, oldest first.
function weekKeysTo(now: string, weeks: number): string[] {
  const d = new Date(now + 'T12:00:00')
  const keys: string[] = []
  for (let i = weeks - 1; i >= 0; i--) {
    const x = new Date(d)
    x.setDate(d.getDate() - i * 7)
    keys.push(isoOf(x))
  }
  return keys
}

const addTo = (by: CardioWeek['by'], kind: string, min: number, km: number, n: number) => {
  const o = by[kind] || (by[kind] = blank())
  o.min += min
  o.km += km
  o.n += n
}

// The cardio logged in workouts: under 'any' and its own kind, each kind counted once a workout.
function addWorkoutCardio(S: Profile, per: Map<string, CardioWeek['by']>, ws: ReturnType<typeof weekStartOf>): void {
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    const day = workoutDay(w)
    const by = day && per.get(weekKey(day, ws))
    if (!by) continue
    const seen = new Set<string>()
    for (const e of Array.isArray(w.entries) ? w.entries : []) {
      const { min, km } = entryCardio(e)
      if (!(min > 0) && !(km > 0)) continue
      for (const kind of ['any', kindOfEntry(e, S)]) {
        if (!kind) continue
        addTo(by, kind, min, km, seen.has(kind) ? 0 : 1)
        seen.add(kind)
      }
    }
  }
}

// Other apps' workouts (lib/activities.ts) of a cardio sport.
function addActivities(S: Profile, per: Map<string, CardioWeek['by']>, ws: ReturnType<typeof weekStartOf>): void {
  for (const a of activitiesOf(S)) {
    const kind = kindOfSport(a.sport)
    const by = kind && per.get(weekKey(a.d, ws))
    if (!by) continue
    addTo(by, 'any', a.min, a.km || 0, 1)
    if (kind !== 'any') addTo(by, kind, a.min, a.km || 0, 1)
  }
}

/** What a goal has reached in one week of cardioWeekTotals. */
export const goalValue = (wk: CardioWeek | null | undefined, goal: Pick<CardioGoal, 'kind' | 'unit'>): number =>
  Number((wk?.by?.[goal.kind] as Record<string, number> | undefined)?.[goal.unit]) || 0

/* ---------------------------------------------------------------- the goals ---- */

const legacyOf = (S: Profile): number => {
  const n = Math.round(Number(S?.cardioGoal))
  return Number.isFinite(n) && n > 0 && n <= (GOAL_MAX.min ?? 0) ? n : 0
}
const isAnyMin = (g: CardioGoal): boolean => g.kind === 'any' && g.unit === 'min'
const roundV = (unit: string, v: number): number => (unit === 'km' ? Math.round(v * 1000) / 1000 : Math.round(v))

/** One stored goal read back, or null for a broken one. */
export function readGoal(x: unknown): CardioGoal | null {
  if (!x || typeof x !== 'object') return null
  const g = x as { kind?: unknown; unit?: unknown; v?: unknown }
  if (
    typeof g.kind !== 'string' ||
    typeof g.unit !== 'string' ||
    !CARDIO_KINDS.includes(g.kind) ||
    !unitsOf(g.kind).includes(g.unit)
  )
    return null
  const v = roundV(g.unit, Number(g.v))
  if (!Number.isFinite(v) || v <= 0 || v > (GOAL_MAX[g.unit] ?? 0)) return null
  return { kind: g.kind, unit: g.unit, v }
}

/** The profile's goals, the big one first: S.cardioGoals read back with S.cardioGoal folded in. */
export function cardioGoalsOf(S: Profile): CardioGoal[] {
  const out: CardioGoal[] = []
  const seen = new Set<string | null>()
  for (const g of Array.isArray(S?.cardioGoals) ? S.cardioGoals : []) {
    const r = readGoal(g)
    const key = r && r.kind + '|' + r.unit
    if (!r || seen.has(key) || out.length >= GOALS_MAX) continue
    seen.add(key)
    out.push(r)
  }
  const legacy = legacyOf(S)
  const i = out.findIndex(isAnyMin)
  if (legacy && i >= 0) out[i] = { ...out[i]!, v: legacy }
  else if (legacy) out.unshift({ kind: 'any', unit: 'min', v: legacy })
  else if (i >= 0) out.splice(i, 1)
  return out
}

/** Writes `goals` into S (mutates it): the list, and the any-minutes goal as S.cardioGoal (0: none). */
export function withCardioGoals<T extends Partial<State>>(S: T, goals: unknown): T {
  const clean: CardioGoal[] = []
  const seen = new Set<string | null>()
  for (const g of Array.isArray(goals) ? goals : []) {
    const r = readGoal(g)
    const key = r && r.kind + '|' + r.unit
    if (!r || seen.has(key) || clean.length >= GOALS_MAX) continue
    seen.add(key)
    clean.push(r)
  }
  const s: Partial<State> = S
  s.cardioGoals = clean
  s.cardioGoal = clean.find(isAnyMin)?.v || 0
  return S
}

/* --------------------------------------------------------------- on screen ---- */

const M_PER_YD = 0.9144

/** The unit a goal shows in: 'min', 'n', 'km' or 'mi', and 'm' or 'yd' for a swim. */
export function shownUnit(goal: Pick<CardioGoal, 'kind' | 'unit'>, S: Profile): string {
  if (goal.unit !== 'km') return goal.unit
  const mi = distUnitOf(S) === 'mi'
  return goal.kind === 'swim' ? (mi ? 'yd' : 'm') : mi ? 'mi' : 'km'
}

/** Stored to shown: km to km, mi, m or yd; minutes and sessions as they are. */
export function toShown(v: unknown, unit: string): number {
  const n = Number(v) || 0
  if (unit === 'mi') return Math.round((n / 1.609344) * 10) / 10
  if (unit === 'km') return Math.round(n * 10) / 10
  if (unit === 'm') return Math.round(n * 1000)
  if (unit === 'yd') return Math.round((n * 1000) / M_PER_YD)
  return Math.round(n)
}
/** Shown back to stored. */
export function fromShown(v: unknown, unit: string): number {
  const n = Number(v) || 0
  if (unit === 'mi') return Math.round(n * 1.609344 * 1000) / 1000
  if (unit === 'm') return n / 1000
  if (unit === 'yd') return Math.round(n * M_PER_YD) / 1000
  return n
}

// The stepper's step, and the first number a new goal gets, in its shown unit.
export const STEP: Record<string, number> = { min: 15, n: 1, km: 1, mi: 1, m: 250, yd: 250 }
const START_DIST: Record<string, Record<string, number>> = {
  km: { run: 10, ride: 50, walk: 15, hike: 10, row: 10, elliptical: 10, ski: 20 },
  mi: { run: 6, ride: 30, walk: 10, hike: 6, row: 6, elliptical: 6, ski: 12 }
}
/** The number a new goal of this kind starts at, in `unit` (shownUnit). */
export function suggestedShown(kind: string, unit: string): number {
  if (unit === 'min') return kind === 'any' ? SUGGESTED_MIN : 60
  if (unit === 'n') return 3
  if (unit === 'm' || unit === 'yd') return 1000
  return START_DIST[unit]?.[kind] || 10
}
