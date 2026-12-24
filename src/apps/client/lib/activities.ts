// Activities (v1.4.5, gm-hooks): a run, a ride, a football match, a climbing night. Sport that is
// not a gym workout: no sets, no volume, no PRs, and they stay out of everything that reads
// S.workouts. They come from three places:
//
//   - the phone's health store (Health Connect, lib/health-sync.ts `sport` read),
//     where Strava, Garmin, Apple Workout, Runna and friends save them ('ah' / 'hc');
//   - an import from another app, which upstream had and ForkLift cut: old data may still say so
//     ('import');
//   - typed in by hand on the day sheet or in History ('manual').
//
// A walk is the exception: another app's walk is never added by itself, only offered on Home
// (lib/walks.ts, docs/design/WALKS.md).
//
// They show in History and the month calendar, they load the muscles they use in the recovery
// model (lib/recovery.ts `activities`).
//
// Stored one entry per session, keyed by its id, like recovery sessions:
//
//   S.activities = { '<id>': { d: '2026-11-06', sport: 'run', min: 42, km?: 8.1, at?: ms, title?: '…',
//                              kcal?: 120, kcalWithRest?: 170 (one of the two, from a watch),
//                              src: 'hc' | 'ah' | 'import' | 'manual' | 'or', _ts }, … }
//
// A removal is a stamped empty entry (`{ _ts }`), never a deleted key, so it syncs. An entry that
// came from the health store keeps its id (derived from the store's own id), so reading it again
// never makes a second one, and a removed one is never brought back (the stamp stays). A walk that was
// refused or removed also keeps when it was: `{ at, end, no: true, _ts }`, which reads as no activity.
import { NOTE_MAX } from '@forklift/core/history'
import { hashId } from '@forklift/core/weigh-ins'
import type { State } from '@forklift/core/model'
import { DAY_MS, dayOf, isDay, noonOf } from '@forklift/core/time'

export const SPORTS = [
  'run',
  'walk',
  'ride',
  'swim',
  'hike',
  'row',
  'ski',
  'football',
  'racket',
  'ball',
  'climb',
  'fight',
  'yoga',
  'dance',
  'other'
] as const
export type Sport = (typeof SPORTS)[number]
const isSport = (v: unknown): v is Sport => (SPORTS as readonly unknown[]).includes(v)
type Maybe<T> = T | null | undefined
type Tr = (s: string, ...args: unknown[]) => string
export const SPORT_LABEL: Record<Sport, string> = {
  run: 'Run',
  walk: 'Walk',
  ride: 'Ride',
  swim: 'Swim',
  hike: 'Hike',
  row: 'Rowing',
  ski: 'Skiing',
  football: 'Football',
  racket: 'Racket sports',
  ball: 'Ball games',
  climb: 'Climbing',
  fight: 'Boxing & martial arts',
  yoga: 'Yoga & pilates',
  dance: 'Dance',
  other: 'Other sport'
}
export const SPORT_ICON: Record<Sport, string> = {
  run: 'figureRun',
  walk: 'figureWalk',
  ride: 'bike',
  swim: 'swim',
  hike: 'tree',
  row: 'arm',
  ski: 'snowflake',
  football: 'target',
  racket: 'bolt',
  ball: 'trophy',
  climb: 'pullup',
  fight: 'boxing',
  yoga: 'stretch',
  dance: 'sparkles',
  other: 'flag'
}
// The durations the sheet offers in one tap, in minutes.
export const SPORT_PRESETS = [30, 60, 90]
export const ACTIVITY_MIN_MAX = 24 * 60
export const SOURCES = ['hc', 'ah', 'import', 'manual', 'or'] as const
export type ActivitySource = (typeof SOURCES)[number]
const isSource = (v: unknown): v is ActivitySource => (SOURCES as readonly unknown[]).includes(v)
const TITLE_MAX = 80

// What a sport asks of the muscles, for the recovery model: per 30 minutes, in hard-set
// equivalents, spread over the muscles by weight (the way musclesOf weights an exercise). Rough on
// purpose and on the gentle side: 90 minutes of football leaves the legs "recovering", a 45-minute
// easy run tired calves, a yoga class next to nothing. lib/recovery.ts caps one session at 12 sets
// per muscle, like a workout.
export const SPORT_LOAD: Record<Sport, { sets: number; muscles: Record<string, number> }> = {
  run: { sets: 3, muscles: { calves: 0.8, quadriceps: 0.6, hamstring: 0.5, gluteal: 0.5, 'hip-flexors': 0.3 } },
  // Nothing: a walk a day would keep the legs from ever reading as rested, and "last trained" on yesterday.
  walk: { sets: 0, muscles: {} },
  ride: { sets: 2.5, muscles: { quadriceps: 0.9, gluteal: 0.5, hamstring: 0.3, calves: 0.3 } },
  swim: { sets: 2, muscles: { lats: 0.7, 'front-delts': 0.4, 'side-delts': 0.3, triceps: 0.3, 'upper-back': 0.3 } },
  hike: { sets: 1.5, muscles: { quadriceps: 0.6, gluteal: 0.6, calves: 0.5, hamstring: 0.3 } },
  row: {
    sets: 2.5,
    muscles: { lats: 0.6, 'upper-back': 0.6, quadriceps: 0.5, gluteal: 0.4, biceps: 0.3, hamstring: 0.3 }
  },
  ski: { sets: 2.5, muscles: { quadriceps: 0.9, gluteal: 0.5, adductors: 0.4, abs: 0.2 } },
  football: {
    sets: 3,
    muscles: { quadriceps: 0.7, hamstring: 0.7, calves: 0.6, gluteal: 0.5, adductors: 0.5, 'hip-flexors': 0.4 }
  },
  racket: {
    sets: 2,
    muscles: { calves: 0.5, quadriceps: 0.5, forearm: 0.5, 'front-delts': 0.3, obliques: 0.3, adductors: 0.3 }
  },
  ball: { sets: 2.5, muscles: { quadriceps: 0.6, calves: 0.6, gluteal: 0.4, hamstring: 0.4, 'front-delts': 0.2 } },
  climb: { sets: 3.5, muscles: { forearm: 1, lats: 0.7, biceps: 0.6, 'upper-back': 0.5, 'rear-delts': 0.3 } },
  fight: {
    sets: 2.5,
    muscles: { 'front-delts': 0.5, 'side-delts': 0.3, triceps: 0.3, obliques: 0.4, abs: 0.3, calves: 0.3 }
  },
  yoga: { sets: 0.5, muscles: { abs: 0.3, 'hip-flexors': 0.3, hamstring: 0.2 } },
  dance: { sets: 1.5, muscles: { calves: 0.5, quadriceps: 0.4, gluteal: 0.3 } },
  other: { sets: 1, muscles: { quadriceps: 0.3, calves: 0.3 } }
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const ISO = /^\d{4}-\d{2}-\d{2}$/
const roundKm = (v: number): number => Math.round(v * 100) / 100

/** An activity as read back (readActivity). */
export interface Activity {
  d: string
  sport: Sport
  min: number
  km?: number
  at?: number
  title?: string
  note?: string
  /** What the watch estimates was burned above rest. */
  kcal?: number
  /** The same with the energy of resting in it, where the part above rest is not known. Never both. */
  kcalWithRest?: number
  src: ActivitySource
}
/** One in the list, with its id and when it was written. */
export type ListedActivity = Activity & { id: string; _ts: number }

const kcalOf = (v: unknown): number => {
  const n = Math.round(Number(v))
  return n > 0 && n < 20000 ? n : 0
}

/** One stored entry read back: { d, sport, min, km?, at?, title?, src } or null for a cleared or broken one. */
export function readActivity(entry: unknown): Activity | null {
  if (!isMap(entry) || typeof entry.d !== 'string' || !ISO.test(entry.d)) return null
  const sport = isSport(entry.sport) ? entry.sport : 'other'
  const min = Math.round(Number(entry.min))
  if (!Number.isFinite(min) || min < 1) return null
  const km = Number(entry.km)
  const at = Number(entry.at)
  const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, TITLE_MAX) : ''
  const note = typeof entry.note === 'string' ? entry.note.trim().slice(0, NOTE_MAX) : ''
  const kcal = kcalOf(entry.kcal)
  const kcalWithRest = kcal ? 0 : kcalOf(entry.kcalWithRest)
  return {
    d: entry.d,
    sport,
    min: Math.min(ACTIVITY_MIN_MAX, min),
    ...(km > 0 && km < 1000 ? { km: roundKm(km) } : {}),
    ...(at > 0 ? { at } : {}),
    ...(title ? { title } : {}),
    ...(note ? { note } : {}),
    ...(kcal ? { kcal } : {}),
    ...(kcalWithRest ? { kcalWithRest } : {}),
    src: isSource(entry.src) ? entry.src : 'manual'
  }
}

// One walk that two phones added while they knew it with another start, from two apps: only the longer one counts.
function withoutDoubleWalks(list: ListedActivity[]): ListedActivity[] {
  const walks = list.flatMap(a => {
    const span = a.id === (a.at && walkId(a.at)) ? spanOf(a) : null
    return span ? [{ id: a.id, ...span }] : []
  })
  if (walks.length < 2) return list
  walks.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
  const double = new Set<string>()
  let last = walks[0]
  for (const w of walks.slice(1)) {
    const same = last && sameTime(last, w) ? last : null
    const longer = same && same.end - same.at >= w.end - w.at ? same : w
    if (same) double.add(longer === same ? w.id : same.id)
    last = longer
  }
  return double.size ? list.filter(a => !double.has(a.id)) : list
}

/** Every activity, newest day first, as { id, d, sport, min, … }. */
export function activitiesOf(S: Maybe<Partial<State>>): ListedActivity[] {
  const map = isMap(S?.activities) ? S.activities : {}
  const out: ListedActivity[] = []
  for (const [id, e] of Object.entries(map)) {
    const a = readActivity(e)
    if (a) out.push({ id, ...a, _ts: Number((e as { _ts?: unknown })._ts) || 0 })
  }
  return withoutDoubleWalks(out).sort((a, b) =>
    a.d < b.d ? 1 : a.d > b.d ? -1 : (b.at || 0) - (a.at || 0) || b._ts - a._ts
  )
}

/** The activities on `iso`. */
export const activitiesOn = (S: Maybe<Partial<State>>, iso: string): ListedActivity[] =>
  activitiesOf(S).filter(a => a.d === iso)

/** The days that hold one, as a Set of ISO dates. */
export const activityDays = (S: Maybe<Partial<State>>): Set<string> => new Set(activitiesOf(S).map(a => a.d))

/** The id a walk from the health store is kept under, by its start: the same on every phone (lib/walks.ts). */
export const walkId = (start: number): string => 'hc' + hashId('walk|' + start)

export interface Span {
  at: number
  end: number
}
// A walk ends some minutes after one has arrived, and the next thing has begun by then.
const TOUCH_MS = 5 * 60e3
/** Whether two spans are of the same time, and don't only touch. */
export const sameTime = (a: Span, b: Span): boolean => Math.min(a.end, b.end) - Math.max(a.at, b.at) > TOUCH_MS

/** When a stored activity was, for one whose start is known. */
export function spanOf(a: Activity | null): Span | null {
  return a?.at ? { at: a.at, end: a.at + a.min * 60e3 } : null
}

/**
 * S.activities with `id` set to `activity`, stamped `now`. Null (or an unusable one) clears it with
 * a stamped empty entry, so the removal syncs. A walk another app noticed leaves its time behind, so
 * that it isn't offered again under another id (lib/walks.ts).
 */
export function withActivity(
  map: unknown,
  id: string | null,
  activity: unknown,
  now: number = Date.now()
): Record<string, unknown> {
  const all = isMap(map) ? map : {}
  const clean = activity ? readActivity(activity) : null
  const had = clean ? null : spanOf(readActivity(all[String(id)]))
  const gone = had && id === walkId(had.at) ? had : null
  const entry = clean ? { ...clean, _ts: now } : gone ? { ...gone, no: true, _ts: now } : { _ts: now }
  return { ...all, [String(id)]: entry }
}

/** What a row calls it: its own title when it came with one, else the sport. */
export const activityName = (a: Maybe<{ title?: string; sport?: unknown }>, tr: Tr = s => s): string =>
  a?.title ? a.title : tr(isSport(a?.sport) ? SPORT_LABEL[a.sport] : SPORT_LABEL.other)

/** The watch's calories in words, or null without any: an estimate, and whether resting is in it. */
export function kcalText(a: Maybe<{ kcal?: number; kcalWithRest?: number }>, tr: Tr = s => s): string | null {
  if (a?.kcal) return tr('about {0} kcal above rest', a.kcal)
  return a?.kcalWithRest ? tr('about {0} kcal, rest included', a.kcalWithRest) : null
}

/** Minutes, sessions and km per sport in the days [from, to], for a month or a report line. */
export interface SportTotal {
  sport: Sport
  n: number
  min: number
  km: number
}
export function activityTotals(
  S: Maybe<Partial<State>>,
  from: string,
  to: string
): { n: number; min: number; km: number; days: number; sports: SportTotal[] } {
  const by: Partial<Record<Sport, SportTotal>> = {}
  let min = 0,
    n = 0,
    km = 0
  const days = new Set()
  for (const a of activitiesOf(S)) {
    if (a.d < from || a.d > to) continue
    const s = (by[a.sport] = by[a.sport] || { sport: a.sport, n: 0, min: 0, km: 0 })
    s.n++
    s.min += a.min
    s.km += a.km || 0
    n++
    min += a.min
    km += a.km || 0
    days.add(a.d)
  }
  const sports = Object.values(by)
    .map(s => ({ ...s, km: roundKm(s.km) }))
    .sort((a, b) => b.min - a.min || (a.sport < b.sport ? -1 : 1))
  return { n, min, km: roundKm(km), days: days.size, sports }
}

/* ---------------------------------------------------------------- recovery ---- */

/**
 * What lib/recovery.ts fatigueOf takes as `activities`: one item per activity of the last
 * `windowMs`, { timestamp, sets: { slug: hard-set equivalents } }. The session's end, if it has
 * a start, else the day's noon. Off with S.activityRecovery === false.
 */
export function activityStimuli(
  S: Maybe<Partial<State>>,
  now: number = Date.now(),
  windowMs: number = 30 * DAY_MS
): { timestamp: number; sets: Record<string, number> }[] {
  if (S?.activityRecovery === false) return []
  const out: { timestamp: number; sets: Record<string, number> }[] = []
  for (const a of activitiesOf(S)) {
    const ts = a.at != null && a.at > 0 ? a.at + a.min * 60e3 : isDay(a.d) ? noonOf(a.d) : NaN
    if (!(ts <= now) || now - ts > windowMs) continue
    const load = SPORT_LOAD[a.sport] || SPORT_LOAD.other
    const scale = (load.sets * a.min) / 30
    if (!load.sets) continue
    const sets: Record<string, number> = {}
    for (const [slug, w] of Object.entries(load.muscles)) sets[slug] = scale * w
    out.push({ timestamp: ts, sets })
  }
  return out
}

/* ----------------------------------------------------------- from elsewhere ---- */

// The names the native readWorkouts answer with (HealthConnectPlugin.java
// sportName): the sports above, plus three that are not activities. 'strength' and 'gym' (an
// elliptical, a stair machine, a treadmill, a spin bike, HIIT) belong in a workout, where ForkLift
// logs them itself; 'walk' would bring every stroll a watch noticed, so Home asks (lib/walks.ts).
export const NOT_ACTIVITY = new Set(['strength', 'gym', 'walk'])

// ForkLift's own records in the hub: never read back as activities.
const OWN_ORIGIN = /^(io\.github\.effcamp\.forklift|ch\.opengym\.app)(\.|$)/

/** Whether a health-store workout record is one ForkLift wrote itself. */
/** A workout record from the phone's health store. */
export interface HealthRecord {
  id?: unknown
  sport?: unknown
  start?: unknown
  end?: unknown
  title?: unknown
  km?: unknown
  origin?: unknown
  clientId?: unknown
}
export const isOwnRecord = (rec: Maybe<HealthRecord>): boolean =>
  /^opengym-/.test(String(rec?.clientId || '')) || OWN_ORIGIN.test(String(rec?.origin || ''))

/** The id an activity read from the store gets: the same record always the same id. */
export const healthActivityId = (rec: Maybe<HealthRecord>, src: string | undefined): string =>
  `${src}` + hashId(String(rec?.id || `${String(rec?.start)}|${String(rec?.sport)}`))

// A workout logged in ForkLift over the same time (a treadmill run the watch also saved as a run).
function overlapsWorkout(S: Maybe<Partial<State>>, start: number, end: number): boolean {
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    const ws = Number(w?.start),
      we = Number(w?.end) || ws
    if (ws > 0 && start < we && end > ws) return true
  }
  return false
}

/**
 * One workout record from the health store (`{ id, sport, start, end, title?, km?, origin?, clientId? }`)
 * as an activity, or null when it is not one: ForkLift's own, strength or gym cardio, a walk, under
 * five minutes, in the future, or over a workout logged here.
 */
export function activityFromHealth(
  rec: Maybe<HealthRecord>,
  S: Maybe<Partial<State>>,
  src: string | undefined,
  now: number = Date.now()
): Activity | null {
  if (!rec || isOwnRecord(rec)) return null
  const sport = String(rec.sport || '')
  if (NOT_ACTIVITY.has(sport)) return null
  const start = Number(rec.start),
    end = Number(rec.end)
  if (!(start > 0) || !(end > start) || end > now + 60e3) return null
  const min = Math.round((end - start) / 60e3)
  if (min < 5) return null
  if (overlapsWorkout(S, start, end)) return null
  return readActivity({
    d: dayOf(start),
    sport: isSport(sport) ? sport : 'other',
    min,
    at: start,
    km: Number(rec.km) || 0,
    title: typeof rec.title === 'string' ? rec.title : '',
    src
  })
}

// One run reaching us twice, from a file and from the health store (#1313): ids differ between
// sources, so it is the same sport starting within five minutes that says so. The starts are
// gathered once per merge, as a file can hold years of sessions.
const SAME_START_MS = 5 * 60e3
type Starts = Partial<Record<Sport, number[]>>
function startsBySport(map: Record<string, unknown>): Starts {
  const by: Starts = {}
  for (const e of Object.values(map)) {
    const a = readActivity(e)
    if (a?.at != null && a.at > 0) (by[a.sport] ||= []).push(a.at)
  }
  return by
}
function sameSession(by: Starts, a: Activity): boolean {
  if (a.at == null || !(a.at > 0)) return false
  const at = a.at
  const list = (by[a.sport] ||= [])
  if (list.some(x => Math.abs(x - at) < SAME_START_MS)) return true
  list.push(at)
  return false
}

/**
 * Health-store workouts into S.activities (mutates S): new ones added, nothing removed, a removed one
 * (a stamped empty entry) never brought back, one already here left as it is. Returns the ids added.
 */
export function mergeHealthActivities(
  S: Partial<State>,
  records: unknown,
  { src, now = Date.now() }: { src?: string; now?: number } = {}
): string[] {
  const map: Record<string, unknown> = isMap(S.activities) ? S.activities : {}
  const added: string[] = [],
    starts = startsBySport(map),
    walks = activitiesOf(S).flatMap(a => (a.sport === 'walk' && a.src === src ? (spanOf(a) ?? []) : []))
  for (const rec of Array.isArray(records) ? (records as HealthRecord[]) : []) {
    const a = activityFromHealth(rec, S, src, now)
    if (!a) continue
    const id = healthActivityId(rec, src)
    if (Object.hasOwn(map, id) || sameSession(starts, a)) continue
    // A walk that was added is that time's answer, also when another app calls it a hike later.
    const span = spanOf(a)
    if (span && walks.some(w => sameTime(w, span))) continue
    map[id] = { ...a, _ts: now }
    added.push(id)
  }
  if (added.length) S.activities = map
  return added
}
