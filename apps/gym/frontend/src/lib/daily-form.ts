// Daily form (v1.4.5, gm-insights): a four-tap check-in before a workout, and "go lighter" when
// the day is a rough one. Optional on every level:
//
//   - S.dailyForm: off until switched on. Undefined means never asked: the Daily form card in Stats
//     asks once (Turn it on / Not for me), and Settings → Workout → Before and during switches it
//     either way. Starting a workout is never held up by the question. Nothing asks with the Health
//     module off.
//   - every row is optional, and Skip starts the workout as planned;
//   - "go lighter" is offered only when the answers add up to a rough day, and is never picked
//     for you: "As planned" stays the default.
//
// What it stores, one entry per day, the way day notes do (lib/day-notes.ts):
//
//   S.dayForm = { '2026-11-06': { sleep: 2, energy: 3, sore: 4, stress: 2, lighter: 'load', _ts }, … }
//
// Each answer is 1 to 5. Sleep and energy: 5 is great. Soreness and stress: 5 is a lot of it, so
// the score turns those two round. A stamped map (lib/sync-merge.ts STAMPED_MAPS), so the phone and
// the laptop each keep the days they answered, and a day answered twice keeps the later answer.
//
// Going lighter changes today's session only, through the same handlers the Coach's mid-workout
// changes use (lib/session-changes.ts): open work sets 10% lighter (rounded to the gym's plates, warm-ups
// re-ramped) or one open work set fewer per exercise. The session is then kept out of progression
// (lib/session-noprog.ts), so an easy day neither moves the next targets up nor counts as a miss.
// The header's "Don't count for progression" shows it and can turn it back on.
import { applyAdapt } from './session-changes.ts'
import { isWarmupRow, hasCompletedWork } from './workout-model.ts'
import { setSessionNoProg } from './session-noprog.ts'
import { isOn } from './modules.ts'
import { setDailyFormSource, type FormScore } from './deload-cycle.ts'
import type { AdaptChange } from './session-changes.ts'
import type { Entry, ISODate, Millis, State, Workout } from '../types/model.ts'

/** The four questions. */
export type FormKey = 'sleep' | 'energy' | 'sore' | 'stress'
/** Each answer 1 to 5, or null when skipped. */
export type FormAnswers = Record<FormKey, number | null>
/** A lighter session: 10% less load, or one set fewer. */
export type Lighter = 'load' | 'sets'
/** A stored day read back (readForm): every answer, and the lighter session picked, if any. */
export interface DayForm extends FormAnswers {
  lighter: Lighter | null
}
/** A day as S.dayForm stores it: the answers given, the lighter pick, and its stamp. */
export interface StoredDayForm extends Partial<Record<FormKey, number>> {
  lighter?: Lighter
  _ts: Millis
}
type Profile = Partial<State> | null | undefined

export const FORM_KEYS: readonly FormKey[] = ['sleep', 'energy', 'sore', 'stress']
// The two that read the other way round: 5 is bad.
const INVERTED = new Set(['sore', 'stress'])
// At or below this average (on the 1-to-5 "how good" scale) the check-in offers to go lighter.
export const ROUGH_AT = 2.5
export const LIGHTER_KINDS: readonly Lighter[] = ['load', 'sets']
export const LIGHTER_PCT = 10

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const rating = (v: unknown): number | null =>
  Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5 ? (v as number) : null
const isLighter = (v: unknown): v is Lighter => LIGHTER_KINDS.includes(v as Lighter)

/** A stored entry read back: { sleep, energy, sore, stress, lighter } with what is missing as null, or null for none. */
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
  return out
}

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

/** How good a day looks, 1 (rough) to 5 (great): the mean of the answers given, soreness and stress turned round. null for none. */
export function formScore(f: Partial<FormAnswers> | null | undefined): number | null {
  if (!f) return null
  const vals = FORM_KEYS.map(k => {
    const v = f[k]
    return v == null ? null : INVERTED.has(k) ? 6 - v : v
  }).filter(v => v != null)
  if (!vals.length) return null
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100
}

/** Whether the answers make a rough day: two answers at least, and a score at or under ROUGH_AT. */
export function isRough(f: Partial<FormAnswers> | null | undefined): boolean {
  if (!f) return false
  const given = FORM_KEYS.filter(k => f[k] != null).length
  const score = formScore(f)
  return given >= 2 && score != null && score <= ROUGH_AT
}

/**
 * Whether starting a workout shows the check-in: 'ask' when it is switched on, else null (off, never
 * asked, the Health module off, or today answered already).
 */
export function checkinMode(S: Profile, today: ISODate): 'ask' | null {
  if (!S || !isOn(S, 'health') || S.dailyForm !== true) return null
  return formOf(S, today) ? null : 'ask'
}

/** Whether the Daily form card asks once whether to switch the check-in on: never asked, and training. */
export const offerCheckin = (S: Profile): boolean =>
  !!S && isOn(S, 'health') && S.dailyForm == null && (S.workouts || []).length >= 3

/** S.dayForm with `iso` set to the answers in `f`, stamped `now`. Empty answers clear the day. */
export function withForm(map: unknown, iso: ISODate, f: unknown, now: Millis = Date.now()): Record<string, unknown> {
  const clean = readForm(f)
  const entry: StoredDayForm = { _ts: now }
  if (clean) {
    for (const k of FORM_KEYS) {
      const v = clean[k]
      if (v != null) entry[k] = v
    }
    if (clean.lighter) entry.lighter = clean.lighter
  }
  return { ...(isMap(map) ? map : {}), [iso]: entry }
}

/**
 * Hours of sleep (from the phone's health store) as the check-in's 1-to-5: under 5 h is 1, then
 * one step per hour, 8 h and more is 5. null without a number.
 */
export function sleepRatingOf(hours: unknown): number | null {
  const h = Number(hours)
  if (!(h > 0)) return null
  if (h < 5) return 1
  if (h < 6) return 2
  if (h < 7) return 3
  if (h < 8) return 4
  return 5
}

const openWork = (entry: Entry | null | undefined) =>
  (entry?.sets || []).filter(s => !isWarmupRow(s) && !hasCompletedWork(s))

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
 * The check-ins as the automatic deload suggestion reads them (lib/deload-cycle.ts, docs/dev/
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
//
// A workout started on the Apple Watch or the Wear OS watch can ask a short check-in first, before
// its 3-2-1: the three questions that matter most for the lifting (sleep, energy, soreness), one tap
// each, one tap to skip it all. Its answers come to the phone as a `dailyForm` event
// (lib/watch-sync.js) and are stored here exactly like the phone's own, so the journal, the history
// and the deload suggestion read them the same.
//
//   S.dailyFormWatch: "Ask on the watch too" under Settings → Workout → Daily check-in. Undefined is
//   on: it only ever counts while the check-in itself is on, so whoever uses the check-in gets it on
//   the wrist too, and nobody else is ever asked.
//
// Never twice a day: the watch hears which day was answered last (watchExtras `checkinDay`) and
// remembers the day it asked itself (a skip counts); a day answered already keeps its answers.
export const WATCH_FORM_KEYS: readonly FormKey[] = ['sleep', 'energy', 'sore']

/** Whether the watches ask the check-in before a workout they start. */
export const watchCheckinOn = (S: Profile): boolean =>
  !!S && isOn(S, 'health') && S.dailyForm === true && S.dailyFormWatch !== false

/** The newest day with an answered check-in (YYYY-MM-DD), or null. */
export function lastFormDay(S: Profile): ISODate | null {
  const days = formDays(S)
  return days.length ? days[days.length - 1]!.d : null
}

/**
 * S.dayForm with the watch's answers `f` on `iso`, or null when there is nothing to store: no
 * answer in it, or that day was answered already (on the phone or another watch: the first one counts).
 */
export function withWatchForm(
  map: unknown,
  iso: unknown,
  f: Partial<Record<FormKey, unknown>> | null | undefined,
  now: Millis = Date.now()
) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const answers: Partial<Record<FormKey, unknown>> = {}
  for (const k of FORM_KEYS) if (f && f[k] != null) answers[k] = f[k]
  if (!readForm(answers)) return null
  if (readForm(isMap(map) ? map[iso] : null)) return null
  return withForm(map, iso, answers, now)
}
