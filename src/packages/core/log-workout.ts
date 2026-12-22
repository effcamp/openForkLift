// A session described rather than tapped through ("dumbbell curls, 12 kg, 12/12/10") turned into
// the workout the app would have saved had it been logged on the phone. Written for the MCP
// server's log_workout tool, which hands it a structured description an LLM read out of what the
// user said, and kept here, pure and beside its test, because it decides what lands in the history.
//
// It follows the finish sheet (sheets/FinishWorkout.tsx) step for step, not the CSV importer: one
// session someone just did is the app's own kind of workout, so a session logged for today gets
// its PR badges and moves the confirmed weights the way Finish does, and one logged into the past
// is a backfill — badges held against the history around it (rebuildPrHistory), confirmed weights
// left alone. A common name resolves the way an import resolves it, to the catalogue's default
// variant ("shoulder press" is the barbell one), and the reply says which; what it does not do is
// pick between names the catalogue spells alike or invent an exercise: those come back as a
// problem to put to the user instead of a workout filed under the wrong lift.
import { EXIDX, canonicalExId, betterWeight, beatsWeight, isCardio } from './exercises.ts'
import { exerciseCandidates, importId, bpFromName } from './exercise-match.ts'
import { bestWeightFor, bestWeightForEntry, workoutVolume, EFFORT } from './history.ts'
import { buildCompletedWorkout } from './finish-workout.ts'
import { withMeaning, entryDbLoad } from './dumbbells.ts'
import { isWarmupRow, syncSideAggregate } from './workout-model.ts'
import { insertChronological, backfillStart } from './backfill.ts'
import { rebuildPrHistory } from './workout-date.ts'
import { stampWorkout } from './sync-merge.ts'
import { exerciseMuscleSnapshot } from './muscles.ts'
import { fromSpeed, speedUnitOf, KMH_PER_MPH } from './speed.ts'
import { clampIncline, inclineFits } from './incline.ts'
import type { DbLoad, Entry, Exercise, SetRow, State, Workout } from './model.ts'
import { dayOf, instantAt, isDay, startOfDay } from './time.ts'

/**
 * A described set, as the caller sent it. The fields are checked here, not trusted: a tool's
 * input is whatever a model wrote.
 */
export interface LogSet {
  reps?: number | null
  seconds?: number | null
  weight?: number | null
  warmup?: boolean
  failure?: boolean
  rir?: number | null
  rpe?: number | null
  minutes?: number | null
  speed?: number | null
  distance?: number | null
  incline?: number | null
  /** The reps or seconds are one side's: a left and a right are logged. */
  perSide?: boolean
}
/** One described exercise: a name or id, and its sets. */
export interface LogExercise {
  exercise?: string | null
  createCustom?: boolean
  bodyPart?: string | null
  note?: string | null
  sets?: LogSet[]
}
/** A described session (buildLoggedWorkout). */
export interface LogInput {
  date?: string
  start?: string | null
  durationMin?: number | null
  name?: string | null
  note?: string | null
  unit?: string | null
  speedUnit?: string | null
  exercises?: LogExercise[]
}
/** Something wrong with the description, and where. */
export interface LogProblem {
  field: string
  problem: string
  exercise?: string | null
  candidates?: Candidate[]
}
/** An exercise a name could mean. */
export interface Candidate {
  id: string
  name: string
  equipment?: string | null
  bodyPart?: string | null
}
/** What a reference names (resolveExercise): an exercise, or a problem. */
export type Resolved =
  | { id: string; name: string; custom?: true; created?: true; problem?: undefined; candidates?: undefined }
  | {
      problem: string
      candidates?: Candidate[]
      id?: undefined
      name?: undefined
      custom?: undefined
      created?: undefined
    }
/** How a name in the description was matched. */
export interface Resolution {
  input: string | null | undefined
  id: string
  name: string
  mode: string
  weightMeans?: DbLoad
  created?: true
}
/** A built session, ready to file (appendLoggedWorkout). */
export interface LoggedWorkout {
  workout: Workout & { start: number; end: number }
  past: boolean
  customEx: Exercise[]
  resolved: Resolution[]
  problems?: undefined
}
type Profile = Pick<State, 'workouts'> & Partial<State>

const LB_TO_KG = 0.45359237
// Past these a number is a typo, not a record: nobody lifts 2 t or does 1,000 reps.
export const LOG_LIMITS = {
  maxKg: 2000,
  maxReps: 1000,
  maxSec: 6 * 3600,
  maxSets: 50,
  maxExercises: 40,
  maxDurationMin: 24 * 60,
  maxCardioMin: 360,
  maxKmh: 60,
  maxIncline: 40
}
export const BODY_PARTS = [
  'back',
  'cardio',
  'chest',
  'lower arms',
  'lower legs',
  'neck',
  'shoulders',
  'upper arms',
  'upper legs',
  'waist'
]

// The least a "just did" squeezed in after today's last session lasts.
const MIN_ROOM_MS = 5 * 60000
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
const nameKey = (n: unknown) =>
  String(n || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
// Enough to tell candidates apart when the user is asked: the catalogue spells some names twice.
const candidateOf = (id: string): Candidate => ({
  id,
  name: EXIDX[id]!.n,
  equipment: EXIDX[id]!.eq || null,
  bodyPart: EXIDX[id]!.bp || null
})
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * The exercise a reference names: a catalogue id (a drawing alias filed under its canonical id,
 * as the importer does), one of the profile's own exercises by id or by name, else a catalogue
 * name that means exactly one entry. Anything else is a problem with the candidates to choose from.
 */
export function resolveExercise(S: Partial<State>, ref: unknown): Resolved {
  const text = String(ref ?? '').trim()
  if (!text) return { problem: 'no exercise named' }
  const customs = (S.customEx || []).filter(c => c && c.id)
  const own = customs.find(c => c.id === text)
  if (own) return { id: own.id, name: own.n, custom: true }
  // Own keys only: `constructor` or `__proto__` is on every object and names no exercise.
  const canon = canonicalExId(text)
  if (Object.hasOwn(EXIDX, text) && Object.hasOwn(EXIDX, canon)) return { id: canon, name: EXIDX[canon]!.n }
  const named = customs.filter(c => nameKey(c.n) === nameKey(text))
  if (named.length === 1) return { id: named[0]!.id, name: named[0]!.n, custom: true }
  if (named.length > 1) {
    return {
      problem: 'several of your own exercises have this name; pass one id',
      candidates: named.map(c => ({ id: c.id, name: c.n }))
    }
  }
  const { id, candidates, kind } = exerciseCandidates(text)
  if (id && EXIDX[id]) return { id, name: EXIDX[id].n }
  return {
    problem:
      kind === 'none' || !candidates.length
        ? 'no exercise in the library matches' + (candidates.length ? '; these only share a word with it' : '')
        : 'more than one exercise matches; pass one id',
    candidates: candidates.filter(c => EXIDX[c]).map(candidateOf)
  }
}

// One described set as the row the app stores, or a reason it cannot be one. `mode` is the
// exercise's: reps and seconds are two different exercises' worth of meaning, never one row.
interface ToProfile {
  toKg: (w: number) => number
  convert: (w: number) => number
}
function rowOf(
  set: LogSet,
  mode: string,
  toProfile: ToProfile
): { row: SetRow; problem?: undefined } | { problem: string; row?: undefined } {
  const reps = num(set.reps),
    secs = num(set.seconds),
    weight = set.weight == null ? 0 : num(set.weight)
  if (weight == null || weight < 0) return { problem: 'weight must be a number of 0 or more' }
  const kg = toProfile.toKg(weight)
  if (kg > LOG_LIMITS.maxKg) return { problem: `weight over ${LOG_LIMITS.maxKg} kg` }
  const row: SetRow =
    mode === 'time'
      ? { sec: secs, w: toProfile.convert(weight), done: true }
      : { w: toProfile.convert(weight), r: reps, done: true }
  if (set.warmup === true) row.phase = 'warmup'
  if (set.failure === true) {
    if (set.warmup === true) return { problem: 'a warm-up set is not taken to failure' }
    row.failure = true
  }
  if (set.rir != null || set.rpe != null) {
    if (mode === 'time') return { problem: 'effort (RIR/RPE) is logged on rep sets only' }
    if (set.rir != null && set.rpe != null) return { problem: 'give RIR or RPE, not both' }
    const kind = set.rir != null ? 'rir' : 'rpe'
    const v = num(set[kind]),
      e = EFFORT[kind]
    if (v == null || v < e.min || v > e.max) return { problem: `${e.hd} must be between ${e.min} and ${e.max}` }
    row[kind] = v
  }
  return { row }
}

/** A row, or what is wrong with it (and where). */
type RowOrProblem = { row: SetRow; problem?: undefined } | { problem: LogProblem; row?: undefined }
const wrong = (field: string, problem: string): RowOrProblem => ({ problem: { field, problem } })

// What a cardio set may not have, and its minutes. Null when it is fine so far.
function cardioSetProblem(s: LogSet, where: string): RowOrProblem | null {
  for (const k of ['reps', 'seconds', 'weight', 'rir'] as const)
    if (s?.[k] != null) return wrong(where, `a cardio set is minutes (and speed or distance), not ${k}`)
  if (s?.warmup === true || s?.failure === true)
    return wrong(where, 'a cardio set is not a warm-up or taken to failure')
  const min = num(s?.minutes)
  if (min == null || !Number.isInteger(min) || min < 1 || min > LOG_LIMITS.maxCardioMin)
    return wrong(where + '.minutes', `whole minutes, 1–${LOG_LIMITS.maxCardioMin}`)
  if (s.speed != null && s.distance != null) return wrong(where, 'give the speed or the distance, not both')
  return null
}

// The speed of a cardio row, given as a speed or worked out from a distance (which is kept, distance.ts).
function cardioPace(s: LogSet, row: SetRow & { speed: number }, where: string, speedUnit: string): RowOrProblem | null {
  const min = row.min as number
  if (s.speed != null) {
    const v = num(s.speed)
    if (v == null || v < 0) return wrong(where + '.speed', 'must be 0 or more')
    row.speed = fromSpeed(v, speedUnit)
  } else if (s.distance != null) {
    const d = num(s.distance)
    if (d == null || d <= 0) return wrong(where + '.distance', 'must be more than 0')
    const km = speedUnit === 'mph' ? d * KMH_PER_MPH : d
    row.km = Math.round(km * 10000) / 10000
    row.speed = Math.round((km / (min / 60)) * 100) / 100
  }
  if (row.speed > LOG_LIMITS.maxKmh)
    return wrong(where, `over ${LOG_LIMITS.maxKmh} km/h: check the unit (speed_unit) or the minutes`)
  return null
}

// The grade and the effort of a cardio row.
function cardioExtras(s: LogSet, row: SetRow, where: string, ex: Exercise | undefined): RowOrProblem | null {
  if (s.incline != null) {
    if (!inclineFits(ex)) return wrong(where + '.incline', 'this exercise has no incline (a bike or a rower)')
    const g = clampIncline(s.incline)
    const pct = num(s.incline)
    if (g == null || (pct !== null && pct < 0) || (pct !== null && pct > LOG_LIMITS.maxIncline))
      return wrong(where + '.incline', `percent, 0–${LOG_LIMITS.maxIncline}`)
    if (g > 0) row.incline = g
  }
  if (s.rpe != null) {
    const v = num(s.rpe),
      e = EFFORT.rpe
    if (v == null || v < e.min || v > e.max) return wrong(where + '.rpe', `RPE must be between ${e.min} and ${e.max}`)
    row.rpe = v
  }
  return null
}

function cardioRow(s: LogSet, where: string, ex: Exercise | undefined, speedUnit: string): RowOrProblem {
  const bad = cardioSetProblem(s, where)
  if (bad) return bad
  const row: SetRow & { speed: number } = { min: num(s.minutes), speed: 0, done: true }
  return cardioPace(s, row, where, speedUnit) || cardioExtras(s, row, where, ex) || { row }
}

// A cardio exercise's described sets as the rows the app stores: { min, speed (km/h), km?, incline?,
// rpe?, done }, as a cardio set finished on the phone. Minutes are whole, as the app's stepper is;
// a distance stands in for the speed (and is kept, distance.ts); no weight, reps or RIR.
function cardioRows(
  sets: LogSet[],
  at: string,
  ex: Exercise | undefined,
  speedUnit: string,
  problems: LogProblem[]
): SetRow[] | null {
  const rows: SetRow[] = []
  const before = problems.length
  sets.forEach((s, j) => {
    const { row, problem } = cardioRow(s, `${at}.sets[${j}]`, ex, speedUnit)
    if (problem) problems.push(problem)
    else rows.push(row)
  })
  return problems.length > before ? null : rows
}

/** What every exercise of a description is read against. */
interface LogCtx {
  S: Profile
  speedUnit: string
  toProfile: ToProfile
  meanings: Record<string, string> | null | undefined
  problems: LogProblem[]
  customEx: Exercise[]
  resolved: Resolution[]
  entries: Entry[]
}

// The exercise a description names; one it asks to create, made as a custom exercise. Null
// (said) when there is none.
function loggedExercise(c: LogCtx, ex: LogExercise, at: string): Extract<Resolved, { name: string }> | null {
  let hit = resolveExercise({ ...c.S, customEx: [...(c.S.customEx || []), ...c.customEx] }, ex?.exercise)
  if (hit.problem && ex?.createCustom === true && String(ex?.exercise ?? '').trim()) {
    const name = String(ex.exercise).trim().slice(0, 80)
    const bp = ex.bodyPart ?? bpFromName(name)
    if (bp == null || !BODY_PARTS.includes(bp)) {
      c.problems.push({
        field: at + '.bodyPart',
        problem: `needed for a new exercise: one of ${BODY_PARTS.join(', ')}`
      })
      return null
    }
    // From the name, like an import's: the same name logged twice before a sync is one exercise.
    const made: Exercise = {
      id: importId('mc', nameKey(name)),
      n: name,
      custom: true,
      eq: 'custom',
      tg: '',
      desc: '',
      bp
    }
    c.customEx.push(made)
    hit = { id: made.id, name: made.n, custom: true, created: true }
  }
  if (hit.problem) {
    c.problems.push({
      field: at + '.exercise',
      exercise: ex?.exercise ?? null,
      problem: hit.problem,
      ...(hit.candidates ? { candidates: hit.candidates } : {})
    })
    return null
  }
  // Resolved: an exercise, not a problem.
  return hit as Extract<Resolved, { name: string }>
}

const noteOf = (ex: LogExercise) =>
  String(ex.note ?? '')
    .trim()
    .slice(0, 280)

// The sets of a lifting exercise, all in reps or all in seconds. Null (said) when they are not.
function liftMode(sets: LogSet[], at: string, problems: LogProblem[]): 'time' | 'reps' | null {
  if (sets.some(st => st?.minutes != null || st?.speed != null || st?.distance != null || st?.incline != null)) {
    problems.push({
      field: at + '.sets',
      problem: 'minutes, speed, distance and incline are for cardio exercises; this one takes reps or seconds'
    })
    return null
  }
  const timed = sets.some(s => s?.seconds != null),
    counted = sets.some(s => s?.reps != null)
  if (timed && counted) {
    problems.push({ field: at + '.sets', problem: 'every set is reps or every set is seconds, not a mix' })
    return null
  }
  return timed ? 'time' : 'reps'
}

function liftRow(s: LogSet, where: string, mode: 'time' | 'reps', toProfile: ToProfile): RowOrProblem {
  const v = mode === 'time' ? num(s?.seconds) : num(s?.reps)
  if (mode === 'time' && !(v != null && v >= 1 && v <= LOG_LIMITS.maxSec))
    return wrong(where, `seconds must be 1–${LOG_LIMITS.maxSec}`)
  if (mode === 'reps' && !(v != null && Number.isInteger(v) && v >= 1 && v <= LOG_LIMITS.maxReps))
    return wrong(where, `reps must be a whole number 1–${LOG_LIMITS.maxReps}`)
  const { row, problem } = rowOf(s, mode, toProfile)
  if (problem) return wrong(where, problem)
  return { row: mode === 'time' ? { ...row!, sec: Math.round(v!) } : row! }
}

// A set done on each side: a left and a right in one row for reps, a row a side for a hold, as the app
// lays them out (history.ts buildSets).
function bySide(row: SetRow, mode: 'time' | 'reps'): SetRow[] {
  if (mode === 'time')
    return [
      { ...row, side: 'L' },
      { ...row, side: 'R' }
    ]
  const { w, r, rir, rpe } = row
  const side: SetRow = { w, r, done: true, ...(rir != null ? { rir } : {}), ...(rpe != null ? { rpe } : {}) }
  return [syncSideAggregate({ ...row, sides: { L: side, R: { ...side } } })]
}

// The meaning of a dumbbell weight is stamped the way a freestyle entry gets it
// (sheets/SwapExercise.tsx): the exercise's own default, so "20 each" stays 20 each.
function liftTarget(c: LogCtx, id: string, mode: 'time' | 'reps', side: boolean) {
  const cfg: { id: string; mode?: string; side?: boolean; dbLoad?: DbLoad } = {
    id,
    ...(mode === 'time' ? { mode: 'time' } : {}),
    ...(side ? { side: true } : {})
  }
  const fixed = c.meanings && Object.hasOwn(c.meanings, id) ? c.meanings[id] : null
  if (fixed === 'each' || fixed === 'total') return { ...cfg, dbLoad: fixed as DbLoad }
  return fixed === 'as' ? cfg : withMeaning(c.S, cfg, id)
}

function logCardio(
  c: LogCtx,
  ex: LogExercise,
  found: Extract<Resolved, { name: string }>,
  own: Exercise | undefined,
  at: string
) {
  const rows = cardioRows(ex.sets as LogSet[], at, own || EXIDX[found.id], c.speedUnit, c.problems)
  if (!rows) return
  const note = noteOf(ex)
  c.entries.push({ id: found.id, sets: rows, target: { id: found.id, mode: 'cardio' }, ...(note ? { note } : {}) })
  c.resolved.push({
    input: ex.exercise,
    id: found.id,
    name: found.name,
    mode: 'cardio',
    ...(found.created ? { created: true } : {})
  })
}

function logLift(c: LogCtx, ex: LogExercise, found: Extract<Resolved, { name: string }>, at: string) {
  const sets = ex.sets as LogSet[]
  const mode = liftMode(sets, at, c.problems)
  if (!mode) return
  const side = sets.some(s => s?.perSide === true)
  if (side && !sets.every(s => s?.perSide === true)) {
    c.problems.push({ field: at + '.sets', problem: 'every set is per side or none is' })
    return
  }
  const rows: SetRow[] = []
  sets.forEach((s, j) => {
    const { row, problem } = liftRow(s, `${at}.sets[${j}]`, mode, c.toProfile)
    if (problem) c.problems.push(problem)
    else rows.push(...(side ? bySide(row, mode) : [row]))
  })
  const target = liftTarget(c, found.id, mode, side)
  const note = noteOf(ex)
  c.entries.push({ id: found.id, sets: rows, target, ...(note ? { note } : {}) })
  c.resolved.push({
    input: ex.exercise,
    id: found.id,
    name: found.name,
    mode,
    ...(target.dbLoad ? { weightMeans: target.dbLoad } : {}),
    ...(found.created ? { created: true } : {})
  })
}

// One described exercise into `c.entries`, or its problems into `c.problems`.
function logExercise(c: LogCtx, ex: LogExercise, i: number) {
  const at = `exercises[${i}]`
  const found = loggedExercise(c, ex, at)
  if (!found) return
  const sets: LogSet[] = Array.isArray(ex.sets) ? ex.sets : []
  if (!sets.length || sets.length > LOG_LIMITS.maxSets) {
    c.problems.push({ field: at + '.sets', problem: `1–${LOG_LIMITS.maxSets} sets` })
    return
  }
  const own = [...(c.S.customEx || []), ...c.customEx].find(x => x?.id === found.id)
  if (isCardio(found.id) || own?.bp === 'cardio') logCardio(c, ex, found, own, at)
  else logLift(c, ex, found, at)
}

/** The day, the length and the units a description gives, each checked. */
interface LogHead {
  date: string
  today: string
  dur: number | undefined
  unit: unknown
  profileUnit: 'kg' | 'lb'
  speedUnit: string
}

function logHead(
  S: Profile,
  input: LogInput | null | undefined,
  now: number,
  fallback: { unit?: string | null; speedUnit?: string | null },
  problems: LogProblem[]
): LogHead {
  const today = dayOf(now)
  const { date, dur } = whenProblems(input, today, problems)
  const profileUnit = S.unit === 'lb' ? 'lb' : 'kg'
  const unit = input?.unit ?? (fallback.unit === 'lb' || fallback.unit === 'kg' ? fallback.unit : profileUnit)
  if (unit !== 'kg' && unit !== 'lb') problems.push({ field: 'unit', problem: "must be 'kg' or 'lb'" })
  // Cardio speeds and distances: in the unit given, else the profile's speed unit; stored in km/h and km.
  const speedUnit = input?.speedUnit ?? fallback.speedUnit ?? speedUnitOf(S)
  if (speedUnit !== 'kmh' && speedUnit !== 'mph')
    problems.push({ field: 'speedUnit', problem: "must be 'kmh' or 'mph'" })
  return { date, today, dur: dur ?? undefined, unit, profileUnit, speedUnit }
}

// The day, the start and the length, each checked.
function whenProblems(input: LogInput | null | undefined, today: string, problems: LogProblem[]) {
  // Checked just below: past the problems it is a real day.
  const date = input?.date as string
  if (!isDay(date)) {
    problems.push({ field: 'date', problem: 'must be a real YYYY-MM-DD date' })
  } else if (date > today) problems.push({ field: 'date', problem: 'is in the future' })
  if (input?.start != null && !HHMM.test(String(input.start)))
    problems.push({ field: 'start', problem: 'must be HH:MM (24 h)' })
  const dur = input?.durationMin
  if (dur != null && !((num(dur) ?? NaN) > 0 && dur <= LOG_LIMITS.maxDurationMin))
    problems.push({ field: 'durationMin', problem: `must be 1–${LOG_LIMITS.maxDurationMin} minutes` })
  return { date, dur }
}

type Span = { start: number; end: number; problems?: undefined } | { problems: LogProblem[] }
const spanProblem = (field: string, problem: string): Span => ({ problems: [{ field, problem }] })

// Today without a start: it ended now. The hour that stands in for a missing length is only as
// long as fits after today's last session (and after midnight), so a "just did" lands after the
// session just logged in the app rather than overlapping it.
function endsNow(S: Profile, date: string, dur: number | undefined, now: number, timedMin: number): Span {
  const end = now
  const midnight = startOfDay(date)
  if (dur != null) {
    const start = end - dur * 60000
    if (start < midnight)
      return spanProblem(
        'durationMin',
        'a session that long ending now began yesterday: give the date and start it began on'
      )
    return { start, end }
  }
  const fallMin = Math.max(60, Math.ceil(timedMin))
  const lastEnd = Math.max(
    0,
    ...(S.workouts || []).filter(w => w?.d === date).map(w => Number(w.end) || Number(w.start) || 0)
  )
  let start = Math.max(end - fallMin * 60000, Math.min(lastEnd, end - Math.ceil(timedMin) * 60000), midnight)
  // Too little room after it — a session on file that ended moments ago, or ends after now
  // (another device's clock ahead) — would make a session of seconds, read back as "0 min":
  // the floor instead, overlapping the last minutes of the one before as the app's backfill
  // allows, and still starting after it began, so it is filed after it as a live finish.
  // (One that starts later still is jumped, and the chronological rule below handles that.)
  if (end - start < MIN_ROOM_MS) start = Math.max(end - MIN_ROOM_MS, midnight)
  return { start, end }
}

// When the session began and ended. A length nobody gave is the backfill's hour (backfill.ts), as
// when a session is logged in the app. Into the past without a start: the backfill's 18:00. A
// length the caller gave is kept as given.
function sessionSpan(S: Profile, input: LogInput, h: LogHead, now: number, timedMin: number): Span {
  const { date, dur } = h
  const past = date < h.today
  // The minutes of cardio and holds are logged facts: a length nobody gave covers them, and a
  // length or start someone gave has to hold them.
  if (dur != null && dur < timedMin)
    return spanProblem('durationMin', `the timed work alone is ${Math.ceil(timedMin)} minutes, longer than the session`)
  const fallMin = Math.max(60, Math.ceil(timedMin))
  let span: Span
  if (input.start != null) {
    const start = instantAt(date, input.start)
    let end = start + (dur ?? fallMin) * 60000
    if (dur == null && !past) end = Math.max(start, Math.min(end, now))
    span = { start, end }
  } else if (past) {
    const start = backfillStart(date)
    span = { start, end: start + (dur ?? fallMin) * 60000 }
  } else span = endsNow(S, date, dur, now, timedMin)
  if (span.problems) return span
  if (span.start > now) return spanProblem('start', 'is later than now')
  // As the app's own backfill refuses one (sheets/LogPastWorkoutSheet.tsx): a finished session that has
  // not finished yet would count its whole length into the stats now.
  if (span.end > now) return spanProblem('durationMin', 'the session would end later than now')
  return span
}

// The id is the description's, not the clock's: the same call made again — its answer lost to a
// timeout, a client retrying — names the same workout, and appendLoggedWorkout keeps one.
// Only what the caller sent goes in, never the start filled in from `now` or a converted weight.
function requestId(input: LogInput, exercises: LogExercise[], dur: number | undefined) {
  return importId(
    'mw',
    JSON.stringify([
      input.date,
      input.start ?? null,
      dur ?? null,
      input.name ?? null,
      input.note ?? null,
      input.unit ?? null,
      exercises.map(ex => [
        ex.exercise,
        ex.createCustom === true,
        ex.note ?? null,
        ex.sets!.map(s => {
          const row: unknown[] = [
            s.reps ?? null,
            s.seconds ?? null,
            s.weight ?? null,
            s.warmup === true,
            s.failure === true,
            s.rir ?? null,
            s.rpe ?? null
          ]
          if (s.perSide === true) row.push('perSide')
          // Cardio's fields join only when there are any: every lifting description keeps the id it
          // always had, so a retry across versions still finds its workout.
          const cardio = [s.minutes, s.speed, s.distance, s.incline]
          return cardio.some(v => v != null) ? [...row, ...cardio.map(v => v ?? null), input.speedUnit ?? null] : row
        })
      ])
    ])
  )
}

/**
 * Build the workout a description stands for, against profile `S`, without touching it.
 *
 * `input`: { date: 'YYYY-MM-DD', start?: 'HH:MM', durationMin?, name?, note?, unit?: 'kg'|'lb',
 *   exercises: [{ exercise, createCustom?, bodyPart?, note?,
 *     sets: [{ reps? | seconds?, weight?, warmup?, failure?, rir? | rpe? }] }] }
 *
 * Returns { workout, past, customEx, resolved } or { problems }: every problem in the whole
 * description at once, so one round trip to the user settles them all.
 *
 * `unit` and `speedUnit` are what a description without its own is read in, and `meanings` what each
 * dumbbell weight means (exercise id → 'as' | 'each' | 'total'). The caller fixes both once per
 * request, from the profile as it first read it: another device switching kg ↔ lb, or a
 * dumbbell default from each to total, between two attempts must not change what the same 20 is.
 */
export function buildLoggedWorkout(
  S: Profile,
  input: LogInput | null | undefined,
  {
    now = Date.now(),
    meanings,
    ...fallback
  }: {
    now?: number
    unit?: string | null
    speedUnit?: string | null
    meanings?: Record<string, string> | null
  } = {}
): LoggedWorkout | { problems: LogProblem[] } {
  const problems: LogProblem[] = []
  const h = logHead(S, input, now, fallback, problems)
  const { unit, profileUnit } = h
  const toProfile: ToProfile = {
    toKg: w => (unit === 'lb' ? w * LB_TO_KG : w),
    // Converted only when the description is in the other unit, to the tenth the importer keeps.
    convert: w => (unit === profileUnit ? w : Math.round((unit === 'lb' ? w * LB_TO_KG : w / LB_TO_KG) * 10) / 10)
  }
  const exercises = Array.isArray(input?.exercises) ? input.exercises : []
  if (!exercises.length) problems.push({ field: 'exercises', problem: 'at least one exercise' })
  if (exercises.length > LOG_LIMITS.maxExercises)
    problems.push({ field: 'exercises', problem: `at most ${LOG_LIMITS.maxExercises}` })
  const c: LogCtx = {
    S,
    speedUnit: h.speedUnit,
    toProfile,
    meanings,
    problems,
    customEx: [],
    resolved: [],
    entries: []
  }
  exercises.slice(0, LOG_LIMITS.maxExercises).forEach((ex, i) => logExercise(c, ex, i))
  if (problems.length) return { problems }
  const { entries, customEx, resolved } = c
  const timedMin = entries.reduce(
    (m, e) => m + e.sets.reduce((a, r) => a + (Number(r.min) || 0) + (Number(r.sec) || 0) / 60, 0),
    0
  )
  // No problems: the input is there, and its date is a real day.
  const input_ = input!
  const span = sessionSpan(S, input_, h, now, timedMin)
  if (span.problems) return { problems: span.problems }
  const { start, end } = span
  const name =
    String(input_.name ?? '')
      .trim()
      .slice(0, 80) || 'Workout'
  const note = String(input_.note ?? '')
    .trim()
    .slice(0, 500)
  const id = requestId(input_, exercises, h.dur)
  // A custom exercise's muscles go with the entry, as Finish writes them: a device that deletes
  // the exercise without ever having seen this workout would otherwise leave its sets crediting
  // no muscle at all.
  const customs = [...(S.customEx || []), ...customEx]
  const workout = buildCompletedWorkout(
    { id, d: h.date, start, name, bw: null, routineIds: [], note, entries },
    {
      end,
      prs: [],
      snapshotFor: (e: Entry) => {
        const x = customs.find(y => y?.id === e.id)
        return x ? exerciseMuscleSnapshot(x) : null
      }
    }
  )
  // finish-workout's whitelist keeps `target`, which a timed hold and a dumbbell meaning need to
  // read back; volume as Finish stores it (warm-ups out, "each" counted per bell).
  workout.vol = workoutVolume(workout)
  return { workout: workout as LoggedWorkout['workout'], past: h.date < h.today, customEx, resolved }
}

const sameEntries = (a: Entry[] | null | undefined, b: Entry[] | null | undefined) =>
  JSON.stringify((a || []).map(e => [e.id, e.sets])) === JSON.stringify((b || []).map(e => [e.id, e.sets]))

/**
 * The workout already in `S` this one repeats: the same request (its id) first, else the same day
 * with the same sets. `sameRequest` tells the two apart: a repeated request is never filed again,
 * the same sets are when the caller says it was a second session.
 */
export function findDuplicate(
  S: Partial<Pick<State, 'workouts'>>,
  workout: Workout
): { workout: Workout; sameRequest: boolean } | null {
  const list = (S.workouts || []).filter(Boolean)
  const own = list.find(w => w.id === workout.id)
  if (own) return { workout: own, sameRequest: true }
  const same = list.find(w => w.d === workout.d && sameEntries(w.entries, workout.entries))
  return same ? { workout: same, sameRequest: false } : null
}

/**
 * File a built workout into `S` (mutated): its new custom exercises, the workout in day order,
 * and — as Finish does — its PR badges and confirmed weights for a session logged today, or for one
 * logged into the past its badges against the history around it and no confirmed weight moved.
 * `allowDuplicate` files a session identical to one already there (two real 3×10s on one day).
 */
export function appendLoggedWorkout(
  S: Partial<State>,
  built: Pick<LoggedWorkout, 'workout' | 'past'> & { customEx?: Exercise[] | null },
  { now = Date.now(), allowDuplicate = false }: { now?: number; allowDuplicate?: boolean } = {}
):
  | { added: true; reason?: undefined; workout: LoggedWorkout['workout'] }
  | { added: false; reason: 'duplicate'; workout: Workout } {
  const dup = findDuplicate(S, built.workout)
  // A second session with the same sets has its own id already (its start or name differs, and
  // both are in the id), so a retry of it is caught by that id like any other.
  if (dup && (dup.sameRequest || !allowDuplicate)) return { added: false, reason: 'duplicate', workout: dup.workout }
  const w = JSON.parse(JSON.stringify(built.workout)) as LoggedWorkout['workout']
  S.customEx = Array.isArray(S.customEx) ? S.customEx : []
  const known = new Set(S.customEx.map(c => c?.id))
  for (const c of built.customEx || [])
    if (!known.has(c.id) && w.entries.some(e => e.id === c.id)) S.customEx.push({ ...c })
  const workouts: Workout[] = (S.workouts = Array.isArray(S.workouts) ? S.workouts : [])
  // Filed before a session already logged — an earlier day, or this morning when tonight's is
  // already in — it is a backfill: a badge it leads with, and one it falsifies on a later session
  // taken away, which the live-finish rule below would leave standing.
  const later = workouts.some(x => x && (x.d > w.d || (x.d === w.d && (Number(x.start) || 0) > w.start)))
  if (built.past || later) {
    stampWorkout(w, now)
    const touched = [...new Set(w.entries.map(e => e.id))]
    S.workouts = rebuildPrHistory(insertChronological(workouts, w), touched, w)
  } else {
    const prs: string[] = (w.prs = [])
    w.entries.forEach(e => {
      const loads = e.sets
        .filter(s => s.done && !isWarmupRow(s))
        .map(s => s.w)
        .filter((x): x is number => x != null && x > 0)
      const mx = loads.length ? loads.reduce((a, b) => betterWeight(e.id, a, b)) : 0
      if (beatsWeight(e.id, mx, bestWeightFor(S as State, e.id, entryDbLoad(e)))) prs.push(e.id)
    })
    const exWeights = (S.exWeights = S.exWeights && typeof S.exWeights === 'object' ? S.exWeights : {})
    w.entries.forEach(e => {
      const mx = bestWeightForEntry(e)
      if (mx > 0 && beatsWeight(e.id, mx, (exWeights[e.id] || {}).w || 0)) exWeights[e.id] = { w: mx, d: w.d }
    })
    S.workouts = insertChronological(workouts, w)
  }
  // What a device's own save stamps (useStore persist): a copy restored without its sync marker
  // compares this, and must not take the server's document for older than its own.
  S._ts = Math.max(now, (Number(S._ts) || 0) + 1)
  // The record just filed: `w` itself, found again by its id.
  return { added: true, workout: (S.workouts.find(x => x.id === w.id) as typeof w | undefined) || w }
}
