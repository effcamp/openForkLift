// What the Android app writes to Health Connect (#200), worked out from the state alone. Health
// Connect is the phone's own store for health data: other apps read the workouts and weigh-ins from
// there. Nothing here talks to it — lib/health-sync.ts hands these records to the native plugin.
//
// Write-only, and only on request: the user turns it on in Settings, on each phone. Every record
// carries a client id of its own (a workout's id, a weigh-in's day), so writing it again replaces
// it instead of adding a second one, and anything openGym wrote can be found and removed again.
import { workoutText } from './workout-text.ts'
import { importId } from '@forklift/core/exercise-match'
import { modeForEntry, hasCompletedWork } from '@forklift/core/workout-model'
import { weightDecimals } from '@forklift/core/format'
import { EXIDX } from '@forklift/core/exercises'
import { activeKcal, bodyKgFor } from './active-energy.ts'
import { workoutSegments } from './health-segments.ts'
import type { Segment } from './health-segments.ts'
import type { Entry, Exercise, State, Workout } from '@forklift/core/model'
import { DAY_MS } from '@forklift/core/time'

type Profile = Partial<State> | null | undefined
/** A workout as Health Connect gets it (HealthConnectPlugin.java). */
export interface SessionRecord {
  id: string
  start: number
  end: number
  type: string
  title: string
  notes: string
  kcal?: number
  segments?: Segment[]
}
/** What was last written per record id: its kind and its hash (planSync). */
export interface Written {
  k: 'session' | 'weight'
  h: string
}
interface RecordOpts {
  unit: string
  nameOf: (entry: Entry) => string
  speedUnit?: string | null
  kg?: number | null
  segments?: boolean
  customEx?: readonly (Exercise | null | undefined)[] | null
  now?: number
}

// Health Connect refuses a title or notes over 1000 characters (ExerciseSessionRecord).
export const TEXT_MAX = 1000

// What Health Connect takes (v1.4.5). It throws for a record outside its ranges and fails the whole
// insert with it. So nothing goes out that it would refuse, and the native side checks the same
// rules again (HealthWrite.java), each record on its own:
//   a workout     an id, a start from 2001 on, an end after it and no more than
//                 a day ahead of this phone's clock (another device's clock may run ahead; a record
//                 further ahead waits until then); longer than MAX_SESSION_MS it is not written
//   calories      and the sets as segments, only for a workout of at most ENERGY_SPAN_MS: a longer
//                 one (forgotten, left running overnight) is written with its real start and end,
//                 as the log has it, but without them
// oxlint-disable-next-line forklift/no-hand-made-days -- a fixed instant in UTC, the same for everyone
export const EPOCH_MS = Date.parse('2001-01-01T00:00:00Z')
export const MAX_SESSION_MS = 7 * DAY_MS
export const ENERGY_SPAN_MS = DAY_MS
export const MAX_KCAL = 20000
export const FUTURE_SLACK_MS = DAY_MS

/** Whether a time (ms) is one Health Connect takes: finite, 2001 or later, not far ahead. */
export const healthTime = (t: number, now: number = Date.now()): boolean =>
  Number.isFinite(t) && t >= EPOCH_MS && t <= now + FUTURE_SLACK_MS

// The session type Health Connect files a workout under. A workout with any
// strength work in it is strength training: ten minutes on the treadmill before the squats do not
// make it a walk. One that is all cardio takes the type of what was done when the catalogue says
// (the machine, else the move's name: a run, a row, burpees and jacks as HIIT), stretching at the
// end of a run leaves it a run, and cardio of two kinds is mixed cardio (#799).
// The native side maps each name to its ExerciseSessionRecord.EXERCISE_TYPE_* constant.
const CARDIO_TYPES: Record<string, string> = {
  '3666': 'walking', // walking on incline treadmill
  '0685': 'running',
  '0684': 'running',
  '3656': 'running',
  '2138': 'biking_stationary',
  '0798': 'biking_stationary',
  '2141': 'elliptical',
  '2331': 'elliptical',
  '2311': 'stair_climbing_machine'
}
export const SESSION_TYPES: string[] = [
  'strength_training',
  'walking',
  'running',
  'biking_stationary',
  'biking',
  'elliptical',
  'stair_climbing_machine',
  'rowing',
  'jump_rope',
  'hiit',
  'mixed_cardio',
  'yoga',
  'flexibility',
  'other_workout'
]

// Catalogue cardio by its name, first match wins: the treadmill before the bike ("run on treadmill"
// is filed with the stationary bike), the bike before the run ("assault bike run").
const BY_NAME: [RegExp, (n: string, ex: Exercise) => string][] = [
  [/treadmill/, n => (/walk/.test(n) ? 'walking' : 'running')],
  [/\b(bike|bicycle|cycl\w*|aquabike)\b/, (n, ex) => (ex.eq === 'stationary bike' ? 'biking_stationary' : 'biking')],
  [/jump rope|skip rope|\bskipping\b/, () => 'jump_rope'],
  [/\brow(ing)?\b/, () => 'rowing'],
  [/\b(walk\w*|marching)\b/, () => 'walking'],
  [/\b(run|running|jog|sprints?|trot)\b/, () => 'running'],
  [/burpee|jacks?\b|mountain climber|squat thrust|battling rope|tuck jump|star jump|hiit|circuit|tabata/, () => 'hiit']
]
const CARDIO_EQ: Record<string, string> = {
  'elliptical machine': 'elliptical',
  'stepmill machine': 'stair_climbing_machine'
}

/** What one exercise counts as for the session type: one of SESSION_TYPES. */
export function exerciseType(entry: Partial<Entry> | null | undefined): string {
  const id = String(entry?.id ?? '')
  const cardio = CARDIO_TYPES[id]
  if (cardio) return cardio
  const ex = EXIDX[id]
  if (ex?.cat === 'yoga') return 'yoga'
  if (ex?.cat === 'stretching' || ex?.cat === 'mobility') return 'flexibility'
  // Cardio by the catalogue, whether it is logged as minutes or as reps (burpees count reps, #717).
  if (ex && (ex.cat === 'cardio' || ex.cat === 'plyometrics' || ex.bp === 'cardio')) {
    const eq = CARDIO_EQ[String(ex.eq)]
    if (eq) return eq
    const n = String(ex.n || '').toLowerCase()
    const hit = BY_NAME.find(([re]) => re.test(n))
    return hit ? hit[1](n, ex) : 'mixed_cardio'
  }
  // A custom exercise logged as cardio: nothing says which.
  return modeForEntry(entry) === 'cardio' ? 'other_workout' : 'strength_training'
}

const CALM = new Set(['yoga', 'flexibility'])

function typeOf(entries: readonly Partial<Entry>[]): string {
  if (!entries.length) return 'other_workout'
  const types = new Set(entries.map(exerciseType))
  if (types.has('strength_training')) return 'strength_training'
  // The stretches after a run or a row: still that run. Only stretching: yoga if any yoga.
  const moving = [...types].filter(x => !CALM.has(x))
  if (!moving.length) return types.has('yoga') ? 'yoga' : 'flexibility'
  if (moving.length === 1) return moving[0] as string
  // Two kinds of cardio, or cardio the catalogue does not place next to one it does.
  return moving.includes('other_workout') ? 'other_workout' : 'mixed_cardio'
}

/** The type of a finished workout, from the exercises with something done in them. */
export function sessionType(w: Pick<Workout, 'entries'> | null | undefined): string {
  return typeOf((w?.entries || []).filter(e => (e.sets || []).some(hasCompletedWork)))
}

/**
 * The type a workout is set to be, before anything is done (the watch's workout session, #799).
 * Null for one with nothing in it yet: the watch keeps its strength training then.
 */
export function plannedType(entries: readonly (Partial<Entry> | null | undefined)[] | null | undefined): string | null {
  const planned = (entries || []).filter((e): e is Partial<Entry> => !!e && e.id != null)
  return planned.length ? typeOf(planned) : null
}

// Cut to TEXT_MAX, never through a surrogate pair (an emoji in a long title).
const clip = (s: string): string => {
  if (s.length <= TEXT_MAX) return s
  const n = /[\uD800-\uDBFF]/.test(s[TEXT_MAX - 2] as string) ? TEXT_MAX - 2 : TEXT_MAX - 1
  return s.slice(0, n) + '…'
}

// The exercises and sets as "Copy as text" writes them, without its heading: the title already
// carries the name, and Health Connect shows the date and the duration itself.
function sessionNotes(w: Workout, opts: Pick<RecordOpts, 'unit' | 'nameOf' | 'speedUnit'>) {
  const blocks = workoutText(w, opts).split('\n\n').slice(1)
  return clip(blocks.join('\n\n'))
}

// A start and an end Health Connect takes, the end after the start, no longer than a session can be.
const sessionSpan = (start: number, end: number, now: number): boolean =>
  healthTime(start, now) && healthTime(end, now) && end > start && end - start <= MAX_SESSION_MS

// The active calories, with `kg` the body weight; null without one. Those an old Wear OS watch
// measured (`w.kcal`, #724) are Health Services' total, so the resting burn comes off (1 kcal per
// kg per hour, the 1 MET the estimate leaves out too); none left, the estimate (lib/active-energy.ts).
function kcalOf(w: Workout, kg: number | null, span: number): number | null {
  const measured = Math.round(Number(w.kcal) - ((kg ?? 0) * span) / 3600e3)
  return kg == null || !(kg > 0) ? null : measured > 0 ? measured : activeKcal(w, kg)
}

/**
 * One exercise session per finished workout. A workout with no start or end (or an end not after
 * its start) is left out rather than given made-up times: Health Connect needs both. So is one the
 * stores would refuse (see EPOCH_MS above): before 2001, ahead of the clock, longer than a week.
 */
export function sessionRecord(
  w: Workout | null | undefined,
  { unit, nameOf, speedUnit, kg = null, segments = false, customEx = [], now = Date.now() }: RecordOpts
): SessionRecord | null {
  const start = Number(w?.start),
    end = Number(w?.end)
  if (!w?.id || !sessionSpan(start, end, now)) return null
  const long = end - start > ENERGY_SPAN_MS
  const rec: SessionRecord = {
    id: 'opengym-w-' + w.id,
    start,
    end,
    type: sessionType(w),
    title: clip(String(w.name || '').trim()),
    notes: sessionNotes(w, { unit, nameOf, speedUnit })
  }
  // The active calories, only when the hub lets openGym write them (kcalOf). A workout longer
  // than a day: no calories (nor segments), see ENERGY_SPAN_MS.
  const kcal = long ? null : kcalOf(w, kg, end - start)
  if (kcal != null && Number.isFinite(kcal) && kcal > 0 && kcal <= MAX_KCAL) rec.kcal = kcal
  // The sets as segments of a strength session (lib/health-segments.ts).
  if (segments && !long && rec.type === 'strength_training') {
    const seg = workoutSegments(w, customEx)
    if (seg.length) rec.segments = seg
  }
  return rec
}

/** The hub's id of a weigh-in openGym wrote before weigh-ins stopped being written: its day, and
 *  its reading unless that is '0'. */
export const weightRecordId = (d: string, rid?: unknown): string =>
  'opengym-bw-' + d + (rid != null && String(rid) !== '0' ? '-' + rid : '')

// A workout brought in from another app's export (upstream's importer, which ForkLift cut, named
// every one 'iw' + a hash of its content; the app's own ids are a timestamp, which has not begun
// with 'iw' since 2016). That app was there when it was done, and most of them wrote it to Apple
// Health or Health Connect already: written again, every past workout was there twice (#881).
// Treated like an imported weigh-in, then: never written, and a copy written before is taken out.
export const isImportedWorkout = (w: Partial<Workout> | null | undefined): boolean =>
  w?.src === 'import' || /^iw[0-9a-z]+$/.test(String(w?.id || ''))

/** Everything the state has to give Health Connect: { sessions, weights }. */
interface KeptBy {
  [key: string]: unknown
  unit: string
  nameOf: RecordOpts['nameOf']
  speedUnit?: string | null
  kcal: boolean
  segments: boolean
  customEx: RecordOpts['customEx']
}
export function healthRecords(
  S: Profile,
  {
    nameOf,
    speedUnit,
    kcal = false,
    segments = false,
    now = Date.now()
  }: { nameOf: RecordOpts['nameOf']; speedUnit?: string | null; kcal?: boolean; segments?: boolean; now?: number }
): { sessions: SessionRecord[]; weights: SessionRecord[] } {
  const unit = S?.unit === 'lb' ? 'lb' : 'kg'
  // `kcal`: the hub allows active energy, so every session carries its estimate. A change of that
  // permission changes the records, so the next sync writes them all again, with or without.
  const o: KeptBy = {
    unit,
    nameOf,
    speedUnit,
    kcal,
    segments,
    customEx: S?.customEx,
    bw: kcal ? S?.bodyweight : null,
    dec: weightDecimals()
  }
  return {
    sessions: (S?.workouts || [])
      .filter(w => !isImportedWorkout(w))
      .map(w => keptSession(S, w, o, now))
      .filter((r): r is SessionRecord => !!r),
    // No weigh-ins: the scale's own app (openScale) owns body weight in Health Connect, and
    // openGym only reads it (lib/health-read.ts).
    weights: []
  }
}

// A save runs this on every set tick, which changes S.active only: update() (store/profile/edits.ts
// draftOf) keeps every finished workout the same object, so its record and fingerprint are kept
// here, and built again once anything they are made from changes: the workout, the unit, the
// names, the weight decimals (Settings), the body weight log
// the calories come from. Nothing changes a record once built (the plugin gets a copy), so its
// fingerprint holds as long as it does.
const kept = new WeakMap<Workout, { rec: SessionRecord; o: KeptBy }>()
const keys = new WeakMap<SessionRecord, string>()
const KEPT_BY = ['unit', 'nameOf', 'speedUnit', 'kcal', 'segments', 'customEx', 'bw', 'dec']
function keptSession(S: Profile, w: Workout, o: KeptBy, now: number): SessionRecord | null {
  const was = kept.get(w)
  if (was && KEPT_BY.every(k => was.o[k] === o[k])) return was.rec
  const rec = sessionRecord(w, { ...o, kg: o.kcal ? bodyKgFor(S as Parameters<typeof bodyKgFor>[0], w) : null, now })
  // One left out may be ahead of the clock, and written once its time comes: never kept.
  if (rec) {
    kept.set(w, { rec, o })
    keys.set(rec, recordKey(rec))
  }
  return rec
}

// A record's content as a short fingerprint, to tell a changed record from one already written as
// it is. Key order is fixed by the builders above, so the same record always gives the same one.
// cyrb53: 53 bits are plenty to tell two versions of one record apart, and the file that keeps a
// fingerprint per record stays small next to a history of hundreds of workouts with their notes.
export const recordKey = (rec: unknown): string => importId('', JSON.stringify(rec))

// A removed day takes all its weigh-ins with it (planSync matches the `*`); one weigh-in
// removed from a day that keeps others is on record in that day's `gone`.
function goneWeighIns(S: Profile, deleted: Deleted, out: Set<string>): void {
  for (const d of Object.keys(deleted.bodyweight)) {
    out.add('opengym-bw-' + d)
    out.add('opengym-bw-' + d + '-*')
  }
  for (const b of (S?.bodyweight || []) as ({ d?: string; gone?: unknown } | null)[]) {
    if (!b?.d || !b.gone || typeof b.gone !== 'object') continue
    for (const [rid, at] of Object.entries(b.gone)) if (Number(at) > 0) out.add(weightRecordId(b.d, rid))
  }
}

/** What was deleted: workouts by id and weigh-ins by day, each with when. */
export interface Deleted {
  workouts: Record<string, number>
  bodyweight: Record<string, number>
}

/**
 * What was deleted of a profile: as the lists of the sync have it (`listed`, store/profile/records.ts deletedOf), what a
 * copy without lists says of itself (S.deleted: a guest's, store/profile/saving.ts noteGone), and what an older version
 * left in the profile: a negative time there is one that was added back, and S.resetIds is what a "Reset everything" took,
 * a weigh-in by its day and time ("2026-09-17|1758…").
 */
export function deletedIn(S: Profile, listed?: Deleted): Deleted {
  const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
  const old = isMap(S?.deleted) ? S.deleted : {}
  const reset = isMap(S?.resetIds) ? S.resetIds : {}
  const of = (field: keyof Deleted): Record<string, number> => {
    const own = Object.entries(isMap(old[field]) ? old[field] : {}).filter(([, at]) => Number(at) > 0)
    const wiped = (Array.isArray(reset[field]) ? (reset[field] as unknown[]) : []).map(k =>
      field === 'workouts' ? String(k) : String(k).replace(/\|.*$/, '')
    )
    return {
      ...Object.fromEntries(wiped.map(k => [k, Number(S?.resetAt) || 0])),
      ...Object.fromEntries(own.map(([k, at]) => [k, Number(at)])),
      ...listed?.[field]
    }
  }
  return { workouts: of('workouts'), bodyweight: of('bodyweight') }
}

/**
 * The record ids openGym has on record as deleted: a workout or a weigh-in day removed on this device or on another one.
 * Only these are taken out of Health: a copy that merely lacks a workout (signed out, a guest
 * copy, a state not loaded yet) never empties Health Connect.
 */
export function goneIds(S: Profile, deleted: Deleted = deletedIn(S)): Set<string> {
  const out = new Set(Object.keys(deleted.workouts).map(k => 'opengym-w-' + k))
  // The copies of imported workouts written before #881: openGym's own, so they go again (the
  // other app's copy, the original, stays).
  for (const w of S?.workouts || []) if (isImportedWorkout(w)) out.add('opengym-w-' + w.id)
  goneWeighIns(S, deleted, out)
  return out
}

/**
 * What a sync has to do, given the records now and `written`, what this phone wrote before
 * ({ [id]: { k: 'session' | 'weight', h: recordKey } }). New and changed records are written,
 * records that are gone from openGym (a deleted workout, a removed weigh-in) are removed.
 * With `gone` (goneIds), only a record on record as deleted is removed; one that is merely
 * missing stays written, and goes once its deletion arrives. Returns { sessions, weights,
 * remove: { sessions: [id], weights: [id] }, written } — `written` being what the phone has
 * written once the sync went through.
 */
export interface SyncPlan {
  sessions: SessionRecord[]
  weights: SessionRecord[]
  remove: { sessions: string[]; weights: string[] }
  written?: Record<string, Written>
}
export function planSync(
  { sessions, weights }: { sessions: readonly SessionRecord[]; weights: readonly SessionRecord[] },
  written: Record<string, Written | undefined> | null = {},
  gone: Set<string> | null = null
): SyncPlan {
  const next: Record<string, Written> = {}
  const out: SyncPlan = { sessions: [], weights: [], remove: { sessions: [], weights: [] } }
  const take = (list: readonly SessionRecord[], k: Written['k'], into: SessionRecord[]) => {
    for (const rec of list) {
      if (next[rec.id]) continue // two workouts with one id: the first is the one written
      const h = keys.get(rec) ?? recordKey(rec)
      next[rec.id] = { k, h }
      if (written?.[rec.id]?.h !== h) into.push(rec)
    }
  }
  take(sessions, 'session', out.sessions)
  take(weights, 'weight', out.weights)
  for (const [id, was] of Object.entries(written || {})) {
    if (next[id]) continue
    if (gone && !isGone(gone, id)) {
      next[id] = was as Written
      continue
    }
    // A weigh-in written before weigh-ins stopped being written is forgotten, not taken out:
    // it is the user's own record of that day now, and the app no longer asks to write weight.
    if (was?.k === 'session') out.remove.sessions.push(id)
  }
  out.written = next
  return out
}

// Whether a written record is on record as deleted: by its own id, or as a weigh-in of a removed
// day ('opengym-bw-<day>-<reading>' under that day's 'opengym-bw-<day>-*').
const isGone = (gone: Set<string>, id: string): boolean =>
  gone.has(id) || (/^opengym-bw-\d{4}-\d{2}-\d{2}-/.test(id) && gone.has(id.slice(0, 21) + '-*'))

/** Every record this phone wrote, by type — what "remove what openGym wrote" takes away. */
export function writtenIds(written: Record<string, Written | undefined> | null = {}): {
  sessions: string[]
  weights: string[]
} {
  const out: { sessions: string[]; weights: string[] } = { sessions: [], weights: [] }
  for (const [id, was] of Object.entries(written || {})) {
    if (was?.k === 'session') out.sessions.push(id)
  }
  return out
}
