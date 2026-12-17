import { EXIDX, betterWeight } from '@forklift/core/exercises'
import {
  modeOf,
  entriesForExercise,
  metricEntriesForExercise,
  metricModeForEntry,
  bestWeightForEntry,
  completedRepsOf,
  workoutAt
} from '@forklift/core/history'
import { speedUnitOf, speedLabel, toSpeed } from '@forklift/core/speed'
import { t, exerciseNameFor } from '@forklift/core/i18n'
import { currentDbLoad, workoutAs } from '@forklift/core/dumbbells'
import { exView, exUnitOf, shownWeight } from '@forklift/core/ex-unit'
import type { DbLoad, Entry, ExCfg, Exercise, SetRow, State, Workout } from '@forklift/core/model'

/** An exercise's muscle snapshot, kept on an entry for exercises the catalogue no longer has. */
interface Snapshot {
  n: string
  bp: string
  tg: string
  eq: string
  desc: string
  primaries: unknown
  sm: unknown
  secondaries: unknown
  muscleGroups: unknown
}
type Snapshotted = Entry & Partial<Snapshot> & { muscleSnapshot?: Partial<Snapshot> }
/** One entry's rows in a metric mode (core/history.ts metricEntriesForExercise). */
interface MetricEntry {
  mode: string | null
  entry: Entry
  rows: SetRow[]
}
interface MetricData {
  mode: string | null
  entries: MetricEntry[]
  rows: SetRow[]
  best: number
}
/** An exercise's current figure, for the picker. */
export interface Current {
  mx: number
  unit: string
  shown?: number | null
}
/** One workout on the exercise chart. */
export interface ExPoint {
  t: number
  y: number
  d: string
  sets: SetRow[]
  target?: ExCfg | null
}

type Reader = (workout: Workout, id: string) => MetricData

/** Reads what a workout did of an exercise, in the metric it was last trained in. */
export function metricReader(S: State): Reader {
  // Dumbbell weights are read in each exercise's current meaning (core/dumbbells.ts), so the
  // chart and its best compare like with like across a switch between per bell and total.
  const meantIn: Record<string, DbLoad> = {}
  return (workout, id) => {
    const entries = metricEntriesForExercise(workoutAs(workout, id, (meantIn[id] ??= currentDbLoad(S, id))), id)
    const mode = entries.at(-1)?.mode || null
    const sameMode = entries.filter((item: MetricEntry) => item.mode === mode)
    const best =
      mode === 'reps'
        ? sameMode.reduce((value: number, item: MetricEntry) => {
            const candidate = bestWeightForEntry(item.entry)
            if (!(candidate > 0)) return value
            return value > 0 ? betterWeight(id, value, candidate) : candidate
          }, 0)
        : 0
    return { mode, entries: sameMode, rows: sameMode.flatMap((item: MetricEntry) => item.rows), best }
  }
}

const listOf = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value == null || value === '' ? [] : [value]
const firstAvailable = (...values: unknown[]) => {
  for (const value of values) {
    const list = listOf(value)
    if (list.length) return list
  }
  return []
}

/** An exercise's name and what a search looks in, read off the log when the catalogue no longer has it. */
export function loggedExercises(workouts: Workout[]) {
  const entryOf = (id: string) =>
    workouts.flatMap((w: Workout) => w.entries).find((e: Entry) => e.id === id) as Snapshotted | undefined
  const nameOf = (id: string): string => {
    const known = EXIDX[id]
    if (known) return exerciseNameFor(known)
    const entry = entryOf(id)
    return entry?.muscleSnapshot?.n || entry?.n || id
  }
  const matcherOf = (id: string) => {
    const known = EXIDX[id]
    if (known) return known
    const entry = entryOf(id)
    const snapshot: Partial<Snapshot> = entry?.muscleSnapshot || {}
    const primaries = firstAvailable(snapshot.primaries, entry?.primaries)
    const secondaries = firstAvailable(
      snapshot.sm,
      snapshot.secondaries,
      snapshot.muscleGroups,
      entry?.sm,
      entry?.secondaries,
      entry?.muscleGroups
    )
    const field = (key: 'n' | 'bp' | 'tg' | 'eq' | 'desc') => snapshot[key] || entry?.[key] || ''
    return {
      n: field('n') || id,
      bp: field('bp'),
      tg: primaries[0] || field('tg'),
      sm: secondaries,
      eq: field('eq'),
      desc: field('desc')
      // No id on purpose: an exercise gone from the catalogue has no aliases of its own to match.
    } as Exercise
  }
  return { nameOf, matcherOf }
}
export type LoggedExercises = ReturnType<typeof loggedExercises>

/** The best of some rows in a metric that is not reps: km/h in the profile's unit, seconds, metres. */
function bestOf(rows: SetRow[], mode: string, speedUnit: ReturnType<typeof speedUnitOf>) {
  const read = (s: SetRow) => {
    if (mode === 'cardio') return toSpeed(s.speed || 0, speedUnit)
    if (mode === 'time') return s.sec || 0
    return mode === 'distance' ? s.m || 0 : s.w || 0
  }
  return Math.max(0, ...rows.map(read))
}

/** An exercise's figure in its last workout that has one. */
function currentOf(S: State, read: Reader, id: string): Current {
  // Cardio is charted and ranked in the profile's speed unit; the sets keep km/h (core/speed.ts).
  const speedUnit = speedUnitOf(S)
  const units: Record<string, string> = { cardio: speedLabel(speedUnit), time: 's', distance: 'm' }
  for (let i = S.workouts.length - 1; i >= 0; i--) {
    const { mode, rows, best } = read(S.workouts[i]!, id)
    if (!mode) continue
    const mx = mode === 'reps' ? best : bestOf(rows, mode, speedUnit)
    const unit = units[mode]
    if (mx > 0 && unit) return { mx, unit }
    // Sorted by the stored weight, labelled in the exercise's own unit (#657).
    if (mx > 0) return { mx, shown: shownWeight(S, id, mx), unit: exUnitOf(S, id) }
    // Unloaded reps work still has a current figure, its rep count. Without this the whole
    // picker label went blank and the exercise sorted to the bottom as if it had no history.
    const reps = mode === 'reps' ? Math.max(0, ...rows.map(completedRepsOf)) : 0
    if (reps > 0) return { mx: reps, unit: t('reps') }
  }
  return { mx: 0, unit: S.unit ?? 'kg' }
}

/** Every exercise in the log, the highest current figure first. */
export function rankedLifts(S: State, read: Reader, { nameOf }: LoggedExercises) {
  const ids = [...new Set<string>(S.workouts.flatMap((w: Workout) => w.entries.map(e => e.id)))].filter(
    id => EXIDX[id] || nameOf(id) !== id
  )
  const current: Record<string, Current> = Object.fromEntries(ids.map(id => [id, currentOf(S, read, id)]))
  ids.sort((a, b) => current[b]!.mx - current[a]!.mx || nameOf(a).localeCompare(nameOf(b)))
  return { ids, current }
}

/** The chosen exercise, and how its history is read. */
export interface Lift {
  id: string
  /** The profile. */
  S: State
  /** The profile as this exercise sees it, in its own weight unit when it has one (#657,
      core/ex-unit.ts). The tiles and totals of the page stay in the profile's unit. */
  XS: State
  mode: string
  /** Never loaded: the progress is the rep count. */
  repsOnly: boolean
  speedUnit: ReturnType<typeof speedUnitOf>
  /** The unit of the top set chart. */
  unit: string | undefined
  read: Reader
}

// A completed reps work row is authoritative for strength metrics, even when the parent
// target also contains timed/cardio work. Entries without reps rows use their selected mode.
function modeIn(workouts: Workout[], id: string, read: Reader): string {
  for (let i = workouts.length - 1; i >= 0; i--) {
    const data = read(workouts[i]!, id)
    if (data.mode) return data.mode
    const entries = entriesForExercise(workouts[i], id)
    for (let j = entries.length - 1; j >= 0; j--) {
      const mode = metricModeForEntry(entries[j])
      if (mode) return mode
    }
  }
  return modeOf({ id })
}

export function liftOf(S: State, id: string, read: Reader): Lift {
  const XS = exView(S, id)
  const mode = modeIn(XS.workouts, id, read)
  const speedUnit = speedUnitOf(S)
  // A pull-up or a push-up carries no weight, so its "best weight" is 0 — and dropping every
  // zero point left the card reading "No data yet" for exercises with a full history behind
  // them (issue #5). When nothing in an exercise's history was ever loaded, the progress IS
  // the rep count, so plot that. Add a weighted set later and it switches back to weight on
  // its own, which is also the honest reading: that is when load became the thing improving.
  const repsOnly =
    mode === 'reps' &&
    !XS.workouts.some((w: Workout) => entriesForExercise(w, id).some((en: Entry) => bestWeightForEntry(en) > 0))
  const units: Record<string, string> = { cardio: speedLabel(speedUnit), time: 's' }
  const unit = units[mode] ?? (repsOnly ? t('reps') : XS.unit)
  return { id, S, XS, mode, repsOnly, speedUnit, unit, read }
}

/** What a set counts for on the top set chart. */
function figureOf({ mode, repsOnly, speedUnit }: Lift, s: SetRow) {
  if (mode === 'cardio') return toSpeed(s.speed || 0, speedUnit)
  if (mode === 'time') return s.sec || 0
  return repsOnly ? completedRepsOf(s) : s.w || 0
}

/** The better of two figures. Weighted work on an assistance machine reads the other way: the
    smallest load is the best (issue #232). Reps, duration and speed are always "more is better". */
const betterOf = ({ id, mode, repsOnly }: Lift, a: number, b: number) =>
  mode === 'reps' && !repsOnly ? betterWeight(id, a, b) : Math.max(a, b)

/** The exercise's workouts with their top figure, oldest first, and the best of them all. */
export function sessionsOf(lift: Lift) {
  const points: ExPoint[] = []
  let best = 0
  for (const w of lift.XS.workouts) {
    const data = lift.read(w, lift.id)
    if (data.mode !== lift.mode) continue
    const weighted = lift.mode === 'reps' && !lift.repsOnly
    const y = weighted ? data.best : Math.max(0, ...data.rows.map(s => figureOf(lift, s)))
    if (!(y > 0)) continue
    points.push({ t: workoutAt(w), y, d: w.d, sets: data.rows, target: data.entries.at(-1)?.entry?.target })
    best = best > 0 ? betterOf(lift, best, y) : y
  }
  return { points, best }
}

/** A session's top set. Heavier wins; an assistance machine's lighter load wins (betterWeight,
    #232); on a tie the set with more reps. */
export function topSetOf(lift: Lift, sets: SetRow[]) {
  let best: SetRow | null = null
  let bv = 0
  for (const s of sets) {
    const v = figureOf(lift, s)
    if (!(v > 0)) continue
    const wins = !best || (v === bv ? completedRepsOf(s) > completedRepsOf(best) : betterOf(lift, bv, v) === v)
    if (wins) {
      best = s
      bv = v
    }
  }
  return best || sets[0] || null
}
