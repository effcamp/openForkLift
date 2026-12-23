// Daily form (v1.4.5, gm-insights; three choices each since #487): a four-tap check-in, once a day on Home
// (components/DailyCheckinCard.tsx) or, on a day that has none yet, before a workout (sheets/StartWorkout.tsx), where "go
// lighter" is offered when the day is a rough one. It records and says nothing about the answers. Optional on every level:
//
//   - S.dailyForm: off until switched on. Undefined means never asked: the Daily form card in Stats
//     asks once (Turn it on / Not for me), and Settings → Workout → Before and during switches it
//     either way. Starting a workout is never held up by the question. Nothing asks with the Health
//     module off.
//   - every row is optional, and Skip starts the workout as planned;
//   - put away for a day (S.dailyFormDay: the × on Home, Skip before a workout), nothing asks again that day;
//   - "go lighter" is offered only before a workout and when the answers add up to a rough day, and is
//     never picked for you: "As planned" stays the default.
//
// What it stores, one entry per day, the way day notes do (core/day-notes.ts):
//
//   S.dayForm = { '2026-11-06': { sleep: 1, energy: 3, fresh: 1, calm: 5, lighter: 'load',
//                                 sleepHours: 5.4, sleepTapped: true,
//                                 where: ['back', 'quads'], freshAt: 1794…, _ts }, … }
//
// High is good for every answer. The three choices write 1, 3 and 5; a day from before #487 may hold a 2 or a 4 (and
// was turned round for good where 5 was bad: lib/new-days.ts). Beside the sleep answer: the hours Health Connect gave,
// whatever was answered, and whether the answer was tapped or only filled in from them. A day without
// `sleepTapped` doesn't say. Beside sore or meh muscles: where, if that was said (lib/sore-spots.ts; a place that is not
// there was not said to be fine), and beside every muscles answer when it was given, for the recovery estimate
// (lib/recovery-check-in.ts). Each day is a record of its own, so the phone and
// the laptop each keep the days they answered, and a day answered twice keeps the later answer.
//
// Going lighter changes today's session only, through the same handlers the Coach's mid-workout
// changes use (lib/session-changes.ts): open work sets 10% lighter (rounded to the gym's plates, warm-ups
// re-ramped) or one open work set fewer per exercise. The session is then kept out of progression
// (lib/session-noprog.ts), so an easy day neither moves the next targets up nor counts as a miss.
// The header's "Don't count for progression" shows it and can turn it back on.
import { applyAdapt } from './session-changes.ts'
import { isSkipped } from '@forklift/core/cut-sets'
import { isWarmupRow, hasCompletedWork } from '@forklift/core/workout-model'
import { setSessionNoProg } from './session-noprog.ts'
import { isOn } from '@forklift/core/modules'
import { setDailyFormSource, type FormScore } from '@forklift/core/deload-cycle'
import type { AdaptChange } from './session-changes.ts'
import { spotsIn, type SpotId } from './sore-spots.ts'
import type { DayFormEntry, Entry, ISODate, Millis, State, Workout } from '@forklift/core/model'

/** The four questions. */
export type FormKey = 'sleep' | 'energy' | 'fresh' | 'calm'
/** Each answer 1 (bad) to 5 (good), or null when skipped. */
export type FormAnswers = Record<FormKey, number | null>
/** A lighter session: 10% less load, or one set fewer. */
export type Lighter = 'load' | 'sets'
/** What is kept beside the sleep answer; null where a day doesn't say. */
export interface SleepSaid {
  /** What Health Connect measured, in hours. */
  sleepHours: number | null
  /** The answer was tapped (true), or only filled in from those hours (false). */
  sleepTapped: boolean | null
}
/** A stored day read back (readForm): every answer, and the lighter session picked, if any. */
export interface DayForm extends FormAnswers, SleepSaid {
  lighter: Lighter | null
  /** Where the muscles are sore, top to bottom; empty when that was not said. */
  where: SpotId[]
  /** When the muscles were answered; null where a day doesn't say. */
  freshAt: Millis | null
}
type Profile = Partial<State> | null | undefined

export const FORM_KEYS: readonly FormKey[] = ['sleep', 'energy', 'fresh', 'calm']
/** What the three choices of a question write, bad to good. */
export const CHOICES = [1, 3, 5] as const
export const LIGHTER_KINDS: readonly Lighter[] = ['load', 'sets']
export const LIGHTER_PCT = 10

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const rating = (v: unknown): number | null =>
  Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5 ? (v as number) : null
const hoursOf = (v: unknown): number | null => (typeof v === 'number' && v > 0 && v <= 24 ? v : null)
const isLighter = (v: unknown): v is Lighter => LIGHTER_KINDS.includes(v as Lighter)

/** A stored entry read back, with what is missing as null; null when it holds no answer. */
export function readForm(entry: unknown): DayForm | null {
  if (!isMap(entry)) return null
  const out = {} as DayForm
  let any = false
  for (const k of FORM_KEYS) {
    out[k] = rating(entry[k])
    if (out[k] != null) any = true
  }
  if (!any) return null
  out.lighter = isLighter(entry.lighter) ? entry.lighter : null
  out.sleepHours = hoursOf(entry.sleepHours)
  out.sleepTapped = out.sleep != null && typeof entry.sleepTapped === 'boolean' ? entry.sleepTapped : null
  out.where = asksWhere(out) ? spotsIn(entry.where) : []
  out.freshAt = out.fresh != null && typeof entry.freshAt === 'number' && entry.freshAt > 0 ? entry.freshAt : null
  return out
}

/** Whether the muscles answer has a place: sore or meh, not fresh. */
export const asksWhere = (f: Pick<FormAnswers, 'fresh'>): boolean => f.fresh != null && f.fresh < 4

/** The check-in of `iso`, or null. */
export const formOf = (S: Profile, iso: ISODate) => readForm(isMap(S?.dayForm) ? S.dayForm[iso] : null)

/** Every answered day, oldest first: [{ d, ...form }]. */
export function formDays(S: Profile): (DayForm & { d: ISODate })[] {
  const map = isMap(S?.dayForm) ? S.dayForm : {}
  return Object.keys(map)
    .sort()
    .map(d => {
      const f = readForm(map[d])
      return f ? { d, ...f } : null
    })
    .filter(f => f !== null)
}

/** How good a day looks, 1 (rough) to 5 (great): the mean of the answers given. null for none. */
export function formScore(f: Partial<FormAnswers> | null | undefined): number | null {
  if (!f) return null
  const vals = FORM_KEYS.map(k => f[k]).filter(v => v != null)
  if (!vals.length) return null
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100
}

/** Whether the answers make a rough day: at least two bad ones, and more bad than good. */
export function isRough(f: Partial<FormAnswers> | null | undefined): boolean {
  if (!f) return false
  const vals = FORM_KEYS.map(k => f[k]).filter(v => v != null)
  const bad = vals.filter(v => v < 3).length
  return bad >= 2 && bad > vals.filter(v => v > 3).length
}

/**
 * What of the check-in there is today: 'ask' when it is switched on and waits for an answer, 'done' once it has one,
 * else null (off, never asked, the Health module off, or put away for today). Starting a workout asks on 'ask' only.
 */
export function checkinMode(S: Profile, today: ISODate): 'ask' | 'done' | null {
  if (!S || !isOn(S, 'health') || S.dailyForm !== true) return null
  if (formOf(S, today)) return 'done'
  return S.dailyFormDay === today ? null : 'ask'
}

/** Whether the Daily form card asks once whether to switch the check-in on: never asked, and training. */
export const offerCheckin = (S: Profile): boolean =>
  !!S && isOn(S, 'health') && S.dailyForm == null && (S.workouts || []).length >= 3

type DayMap = NonNullable<State['dayForm']>
const KNOWN = new Set<string>([...FORM_KEYS, 'lighter', 'sleepHours', 'sleepTapped', 'where', 'freshAt'])
const unknownIn = (entry: unknown): Record<string, unknown> =>
  isMap(entry) ? Object.fromEntries(Object.entries(entry).filter(([k]) => !KNOWN.has(k))) : {}

/** S.dayForm with `iso` set to the answers in `f`, stamped `now`. Empty answers clear the day. What another version of the
    app keeps with the day stays. */
export function withForm(map: unknown, iso: ISODate, f: unknown, now: Millis = Date.now()): DayMap {
  const clean = readForm(f)
  const days = (isMap(map) ? map : {}) as DayMap
  const entry: DayFormEntry = { ...unknownIn(days[iso]), _ts: now }
  if (clean) {
    for (const k of FORM_KEYS) {
      const v = clean[k]
      if (v != null) entry[k] = v
    }
    if (clean.lighter) entry.lighter = clean.lighter
    if (clean.sleepHours != null) entry.sleepHours = clean.sleepHours
    if (clean.sleepTapped != null) entry.sleepTapped = clean.sleepTapped
    if (clean.where.length) entry.where = clean.where
    if (clean.freshAt != null) entry.freshAt = clean.freshAt
  }
  return { ...days, [iso]: entry }
}

/* ---------- answering ---------- */

const EMPTY: DayForm = {
  sleep: null,
  energy: null,
  fresh: null,
  calm: null,
  lighter: null,
  sleepHours: null,
  sleepTapped: null,
  where: [],
  freshAt: null
}

/**
 * The day's answers as the questions show them, with the sleep row filled in from last night's `hours` until it is tapped:
 * `suggested` says so. Hours beside no sleep answer mean that it was taken back, so it is not filled in again.
 */
export function suggestSleep(
  given: DayForm | null,
  hours: number | null | undefined
): { form: DayForm; suggested: boolean } {
  const f = given ?? EMPTY
  const tapped = f.sleep != null ? f.sleepTapped !== false : f.sleepTapped === true || f.sleepHours != null
  const sleepHours = hoursOf(hours) ?? f.sleepHours
  if (tapped) return { form: { ...f, sleepHours }, suggested: false }
  const sleep = sleepRatingOf(sleepHours)
  return { form: { ...f, sleep, sleepHours, sleepTapped: sleep == null ? null : false }, suggested: sleep != null }
}

/** The answers with choice `v` of question `k` tapped: chosen, or taken back when it was. The first tap on a suggested
    answer makes it yours. */
export function tapAnswer(f: DayForm, k: FormKey, v: number, now: Millis = Date.now()): DayForm {
  const confirms = k === 'sleep' && f.sleepTapped === false
  const next: DayForm = { ...f, [k]: f[k] === v && !confirms ? null : v }
  if (k === 'sleep') next.sleepTapped = true
  if (k === 'fresh') {
    next.freshAt = next.fresh == null ? null : now
    if (!asksWhere(next)) next.where = []
  }
  return next
}

/** The answers with a place tapped: added, or taken off. */
export const tapSpot = (f: DayForm, id: SpotId): DayForm => ({
  ...f,
  where: f.where.includes(id) ? f.where.filter(x => x !== id) : spotsIn([...f.where, id])
})

/** Whether nothing was tapped: at most the sleep that Health Connect filled in. */
export const onlySuggested = (f: DayForm): boolean =>
  FORM_KEYS.every(k => f[k] == null || (k === 'sleep' && f.sleepTapped === false))

/** The answers `f` of the sheet before a workout over those the day has meanwhile (Home's, another device's): what was left out
    on the sheet stays, and so does an answer where the sheet only has the suggested sleep. */
export function addAnswers(day: DayForm | null, f: DayForm): DayForm {
  if (!day) return f
  const out: DayForm = {
    ...day,
    energy: f.energy ?? day.energy,
    calm: f.calm ?? day.calm,
    lighter: f.lighter ?? day.lighter
  }
  if (f.sleep != null && (f.sleepTapped || day.sleep == null))
    Object.assign(out, { sleep: f.sleep, sleepHours: f.sleepHours, sleepTapped: f.sleepTapped })
  if (f.fresh != null) Object.assign(out, { fresh: f.fresh, where: f.where, freshAt: f.freshAt })
  return out
}

/** Whether each of the four questions has an answer. */
export const allAnswered = (f: FormAnswers): boolean => FORM_KEYS.every(k => f[k] != null)

/** Hours of sleep (from the phone's health store) as an answer: under 6 h is Poor, under 7 h OK, from there on
    Great. null without a number. */
export function sleepRatingOf(hours: unknown): number | null {
  const h = Number(hours)
  if (!(h > 0)) return null
  return h < 6 ? 1 : h < 7 ? 3 : 5
}

const openWork = (entry: Entry | null | undefined) =>
  (isSkipped(entry) ? [] : entry?.sets || []).filter(s => !isWarmupRow(s) && !hasCompletedWork(s))

/**
 * The changes "go lighter" makes to `active`, in the Coach's change format (lib/session-changes.ts):
 * 'load' takes LIGHTER_PCT off every open work set that has a weight; 'sets' drops one open work set
 * from every exercise that has two or more. Exercises with nothing to change are left alone.
 */
export function lighterChanges(active: Pick<Workout, 'entries'> | null | undefined, kind: string): AdaptChange[] {
  const out: AdaptChange[] = []
  ;(active?.entries || []).forEach((e, i) => {
    const open = openWork(e)
    if (!open.length) return
    const id = 'lighter-' + i
    if (kind === 'load') {
      const weighted = open.some(
        s => Number(s.w) > 0 || Number((s.sides as { L?: { w?: unknown } } | undefined)?.L?.w) > 0
      )
      if (weighted) out.push({ id, type: 'weight', entry: i, exId: e.id, pct: -LIGHTER_PCT })
    } else if (kind === 'sets' && open.length >= 2) {
      out.push({ id, type: 'sets', entry: i, exId: e.id, sets: open.length - 1 })
    }
  })
  return out
}

/**
 * Applies "go lighter" to the session in the store draft `s` (mutated). Returns how many
 * exercises changed; with none, nothing happens (not even the progression pause).
 */
export function goLighter(s: State | null | undefined, kind: unknown): number {
  if (!s?.active || !isLighter(kind)) return 0
  const changes = lighterChanges(s.active, kind)
  if (!changes.length) return 0
  const { applied } = applyAdapt(
    s,
    { kind: 'adapt', changes },
    changes.map(c => c.id)
  )
  if (!applied.length) return 0
  setSessionNoProg(s.active, true)
  s.active.lighter = kind
  return applied.length
}

/** Whether a session can be made lighter at all in this way (the check-in offers only those that can). */
export const canGoLighter = (active: Pick<Workout, 'entries'> | null | undefined, kind: string) =>
  lighterChanges(active, kind).length > 0

/**
 * The check-ins as the automatic deload suggestion reads them (core/deload-cycle.ts, docs/design/
 * DELOAD_WEEKS.md): the days from `from` to `to` (inclusive) with an answer, each as its form score
 * turned into 0 (rough) to 1 (great). With the Health module off there is no daily form to read.
 */
export function dailyFormSource(S: Profile, from: ISODate, to: ISODate): FormScore[] {
  if (!S || !isOn(S, 'health')) return []
  return formDays(S)
    .filter(f => f.d >= from && f.d <= to)
    .map(f => ({ d: f.d, score: Math.round(((formScore(f)! - 1) / 4) * 100) / 100 }))
}

/** Hands the check-ins to the deload suggestion. Called once at start-up (start.tsx). */
export const registerDailyFormSource = () => setDailyFormSource(dailyFormSource)

/* ---------- the check-in on the watch (#1535) ---------- */
