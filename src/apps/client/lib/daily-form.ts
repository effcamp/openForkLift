// The daily check-in (v1.4.5, gm-insights; one tap since #631), once a day on Home (components/DailyCheckinCard.tsx) or, on
// a day that has no answer yet, before a workout (sheets/StartWorkout.tsx): All good, or what is wrong. It records, says
// nothing about the answers and changes nothing about a workout. Optional on every level:
//
//   - S.dailyForm: off until switched on. Undefined means never asked: the Daily form card in Stats
//     asks once (Turn it on / Not for me), and Settings → Workout → Before and during switches it
//     either way. Starting a workout is never held up by the question. Nothing asks with the Health
//     module off.
//   - a day can be left alone, and Start works without an answer;
//   - put away for a day (S.dailyFormDay: the × on Home, Skip before a workout), nothing asks again that day.
//
// What it stores, one entry per day, the way day notes do (core/day-notes.ts):
//
//   S.dayForm = { '2026-11-06': { energy: 5, fresh: 1, calm: 5, where: ['back', 'quads'], freshAt: 1794…,
//                                 sleep: 1, sleepTapped: true, sleepHours: 7.1, _ts }, … }
//
// `energy`, `fresh` and `calm` are written together: 1 for what is wrong (Tired, Sore, Stressed or headache) and 5 for what
// isn't, so All good is three times 5. Sleep is apart: `sleep` is there only when it was said, 1 (Slept badly) or 5 (Slept
// well), and wins over the hours that Health Connect measured, which are kept beside it: in
// `sleepHours`, or in S.nightHours, { [iso]: 7.1 }, when they arrive after the answer.
// Beside sore muscles: where, if that was said (lib/sore-spots.ts; a place that is not there was not said to be fine), and
// beside every muscles answer when it was given, for the recovery estimate (lib/recovery-check-in.ts). Each day is a
// record of its own, so the phone and the laptop each keep the days they answered, and a day answered twice keeps the
// later answer.
//
// Days from before #631, and those of a phone that is not updated yet, had four questions of up to five answers, each to be
// skipped: 1 and 2 are wrong, 4 and 5 are fine, and 3 is neither. `sleepTapped: false` is a sleep answer that was only
// filled in from the hours, so nobody said it. `lighter` is from before #549, when a lighter session was offered: it is
// read and kept, and written no more (an easy session is lib/easy-session.ts).
//
// A day without an answer counts as fine (sleep aside), and nothing is saved for it. Only from the day the version with
// #631 was first used with the check-in on, and not while it was off: S.dailyFormOn = { '2026-12-27': true, … } notes from
// which day it was on or off (noteSwitch, wasOn).
import { isOn } from '@forklift/core/modules'
import { todayISO } from '@forklift/core/format'
import { setDailyFormSource, type FormScore } from '@forklift/core/deload-cycle'
import { spotsIn, type SpotId } from './sore-spots.ts'
import { sleepHoursOn, type VitalsStore } from './vitals.ts'
import type { DayFormEntry, ISODate, Millis, State } from '@forklift/core/model'

/** What can be wrong: tired, sore, stressed or a headache. */
export type Thing = 'energy' | 'fresh' | 'calm'
export type FormKey = 'sleep' | Thing
/** Each answer 1 (bad) to 5 (good), or null where a day doesn't say. */
export type FormAnswers = Record<FormKey, number | null>
/** The lighter session of a day from before #549: 10% less load, or one set fewer. */
export type Lighter = 'load' | 'sets'
/** What is kept beside the sleep answer; null where a day doesn't say. */
export interface SleepSaid {
  /** What Health Connect measured, in hours. */
  sleepHours: number | null
  /** The answer was tapped (true), or only filled in from those hours by an app from before #631 (false). */
  sleepTapped: boolean | null
}
/** A stored day read back (readForm). */
export interface DayForm extends FormAnswers, SleepSaid {
  lighter: Lighter | null
  /** Where the muscles are sore, top to bottom; empty when that was not said. */
  where: SpotId[]
  /** When the muscles were answered; null where a day doesn't say. */
  freshAt: Millis | null
}
type Profile = Partial<State> | null | undefined

export const THINGS: readonly Thing[] = ['energy', 'fresh', 'calm']
const FORM_KEYS: readonly FormKey[] = ['sleep', ...THINGS]
/** What an answer writes. */
export const WRONG = 1
export const FINE = 5
const LIGHTER_KINDS: readonly Lighter[] = ['load', 'sets']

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
  out.where = hasPlaces(out) ? spotsIn(entry.where) : []
  out.freshAt = out.fresh != null && typeof entry.freshAt === 'number' && entry.freshAt > 0 ? entry.freshAt : null
  return out
}

/** Whether the muscles answer can have places: sore, or meh in an app from before #631. */
const hasPlaces = (f: Pick<FormAnswers, 'fresh'>): boolean => f.fresh != null && f.fresh < 4

/** What an answer says. 'between': the middle one of before #631, which counts on neither side. */
export const sayOf = (v: number | null | undefined): 'wrong' | 'fine' | 'between' | null =>
  v == null ? null : v < 3 ? 'wrong' : v > 3 ? 'fine' : 'between'

/** The sleep answer that somebody gave, and not the hours. */
export const saidSleep = (f: Pick<DayForm, 'sleep' | 'sleepTapped'>): number | null =>
  f.sleepTapped === false ? null : f.sleep

/** Whether somebody answered anything. */
export const isAnswered = (f: DayForm | null): f is DayForm =>
  !!f && (THINGS.some(k => f[k] != null) || saidSleep(f) != null)

/** Whether All good was said: none of the three is wrong. Says nothing of the sleep. */
export const allGood = (f: FormAnswers): boolean => THINGS.every(k => sayOf(f[k]) === 'fine')

/** The check-in of `iso`, or null. */
export const formOf = (S: Profile, iso: ISODate) => readForm(isMap(S?.dayForm) ? S.dayForm[iso] : null)

/** Every answered day, oldest first: [{ d, ...form }]. */
export function formDays(S: Profile): (DayForm & { d: ISODate })[] {
  const map = isMap(S?.dayForm) ? S.dayForm : {}
  return Object.keys(map)
    .sort()
    .map(d => {
      const f = readForm(map[d])
      return isAnswered(f) ? { d, ...f } : null
    })
    .filter(f => f !== null)
}

/**
 * What of the check-in there is today: 'ask' when it is switched on and waits for an answer, 'done' once it has one,
 * else null (off, never asked, the Health module off, or put away for today). Starting a workout asks on 'ask' only.
 */
export function checkinMode(S: Profile, today: ISODate): 'ask' | 'done' | null {
  if (!S || !isOn(S, 'health') || S.dailyForm !== true) return null
  if (isAnswered(formOf(S, today))) return 'done'
  return S.dailyFormDay === today ? null : 'ask'
}

/** Whether the Daily form card asks once whether to switch the check-in on: never asked, and training. */
export const offerCheckin = (S: Profile): boolean =>
  !!S && isOn(S, 'health') && S.dailyForm == null && (S.workouts || []).length >= 3

type DayMap = NonNullable<State['dayForm']>
const KNOWN = new Set<string>([...FORM_KEYS, 'lighter', 'sleepHours', 'sleepTapped', 'where', 'freshAt'])
const unknownIn = (entry: unknown): Record<string, unknown> =>
  isMap(entry) ? Object.fromEntries(Object.entries(entry).filter(([k]) => !KNOWN.has(k))) : {}

/** S.dayForm with `iso` set to the answers in `f`, stamped `now`. Without an answer the day is cleared. What another version of the
    app keeps with the day stays. */
export function withForm(map: unknown, iso: ISODate, f: unknown, now: Millis = Date.now()): DayMap {
  const clean = readForm(f)
  const days = (isMap(map) ? map : {}) as DayMap
  const entry: DayFormEntry = { ...unknownIn(days[iso]), _ts: now }
  if (isAnswered(clean)) {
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

/** Minutes asleep as the hours a day keeps. */
const hoursFrom = (min: number): number | null => hoursOf(Math.round(min / 6) / 10)

/** The day's answers as the card opens them, with the `min` minutes measured last night. A sleep answer that was only
    filled in from the hours is none. */
export function openDay(given: DayForm | null, min: number | null | undefined): DayForm {
  const f = given ?? EMPTY
  const sleep = saidSleep(f)
  return {
    ...f,
    sleep,
    sleepTapped: sleep == null ? null : true,
    sleepHours: (min ? hoursFrom(min) : null) ?? f.sleepHours
  }
}

/** The three answers, with what is in `wrong` as wrong and the rest as fine. */
function withThings(f: DayForm, wrong: ReadonlySet<Thing>, now: Millis): DayForm {
  const next = { ...f }
  for (const k of THINGS) {
    const say = wrong.has(k) ? 'wrong' : 'fine'
    if (sayOf(f[k]) === say) continue
    next[k] = say === 'wrong' ? WRONG : FINE
    if (k === 'fresh') next.freshAt = now
  }
  if (!wrong.has('fresh')) next.where = []
  return next
}
const withoutThings = (f: DayForm): DayForm => ({
  ...f,
  energy: null,
  fresh: null,
  calm: null,
  where: [],
  freshAt: null
})

/** All good tapped: nothing is wrong, or the answer taken back. The sleep stays as it is. */
export const tapAllGood = (f: DayForm, now: Millis = Date.now()): DayForm =>
  allGood(f) ? withoutThings(f) : withThings(f, new Set(), now)

/** Something wrong tapped: marked, or taken off. With the last one taken off, there is no answer any more. */
export function tapThing(f: DayForm, k: Thing, now: Millis = Date.now()): DayForm {
  const wrong = new Set(THINGS.filter(x => sayOf(f[x]) === 'wrong'))
  if (!wrong.delete(k)) wrong.add(k)
  return wrong.size ? withThings(f, wrong, now) : withoutThings(f)
}

/** Slept badly (WRONG) or Slept well (FINE) tapped: said, or taken back, after which the hours count again. */
export function tapSleep(f: DayForm, v: number): DayForm {
  const back = sayOf(f.sleep) === sayOf(v)
  return { ...f, sleep: back ? null : v, sleepTapped: back ? null : true }
}

/** The answers with a place tapped: added, or taken off. */
export const tapSpot = (f: DayForm, id: SpotId): DayForm => ({
  ...f,
  where: f.where.includes(id) ? f.where.filter(x => x !== id) : spotsIn([...f.where, id])
})

/** The answers `f` of the sheet before a workout over those the day has meanwhile (Home's, another device's): what was left out
    on the sheet stays. */
export function addAnswers(day: DayForm | null, f: DayForm): DayForm {
  if (!day) return f
  const { energy, fresh, calm, where, freshAt, sleep, sleepTapped } = f
  return {
    ...day,
    ...(THINGS.some(k => f[k] != null) ? { energy, fresh, calm, where, freshAt } : {}),
    ...(sleep != null ? { sleep, sleepTapped } : {}),
    sleepHours: f.sleepHours ?? day.sleepHours
  }
}

/** The hours slept that are kept with the day: those that came in after it was answered, else those of the answer. */
export function keptHours(S: Profile, iso: ISODate): number | null {
  const late = isMap(S?.nightHours) ? hoursOf(S.nightHours[iso]) : null
  return late ?? formOf(S, iso)?.sleepHours ?? null
}

/**
 * Keeps the hours of sleep that a read of Health Connect brought for the days from `from` on that have an answer: a watch often
 * sends a night after the check-in was answered. In S.nightHours, not in the day itself: nobody tapped anything, and writing the
 * day again would put this phone's copy over what was answered since on another device. Only what this read changed or a day
 * lacks is written, so two phones that measured differently don't keep correcting each other. Changes `s`, but nothing in
 * it in place; true when there was something.
 */
export function addSleepHours(
  s: Partial<State>,
  before: Partial<VitalsStore> | null | undefined,
  after: VitalsStore,
  from: ISODate
): boolean {
  const late: Record<ISODate, number> = {}
  for (const d of Object.keys(after.days)) {
    const hours = sleepHoursOn(after, d)
    if (d < from || hours == null || !isAnswered(formOf(s, d))) continue
    const kept = keptHours(s, d)
    if (kept === hours || (kept != null && sleepHoursOn(before, d) === hours)) continue
    late[d] = hours
  }
  if (!Object.keys(late).length) return false
  s.nightHours = { ...s.nightHours, ...late }
  return true
}

/* ---------- days without an answer ---------- */

/** Whether the check-in was on that day, by what was noted: a day without an answer then counts as fine. */
export function wasOn(S: Profile, iso: ISODate): boolean {
  const log = isMap(S?.dailyFormOn) ? S.dailyFormOn : {}
  let last = ''
  for (const d of Object.keys(log)) if (d <= iso && d > last) last = d
  return last !== '' && log[last] === true
}

/** Notes that the check-in is on or off from today, when that is not what the profile says. Called when the app opens and
    when the switch changes, here or on another device (App.tsx). */
export function noteSwitch(S: Profile, update: (fn: (s: State) => void) => void, today: ISODate = todayISO()): void {
  const on = S?.dailyForm === true
  if (wasOn(S, today) === on) return
  update(s => {
    s.dailyFormOn = { ...s.dailyFormOn, [today]: on }
  })
}

/* ---------- the deload suggestion ---------- */

/**
 * The check-ins as the automatic deload suggestion reads them (core/deload-cycle.ts, docs/design/
 * DELOAD_WEEKS.md): the days from `from` to `to` (inclusive) with an answer, each 1 with nothing wrong, 0.5 with one
 * thing and 0 with more, Slept badly being one. With the Health module off there is no daily form to read.
 */
export function dailyFormSource(S: Profile, from: ISODate, to: ISODate): FormScore[] {
  if (!S || !isOn(S, 'health')) return []
  return formDays(S)
    .filter(f => f.d >= from && f.d <= to)
    .map(f => {
      const wrong = [...THINGS.map(k => f[k]), saidSleep(f)].filter(v => sayOf(v) === 'wrong').length
      return { d: f.d, score: Math.max(0, 1 - wrong / 2) }
    })
}

/** Hands the check-ins to the deload suggestion. Called once at start-up (start.tsx). */
export const registerDailyFormSource = () => setDailyFormSource(dailyFormSource)
