// The guided round of body measurements (#552): one spot after the other, each measured twice, and what a tape gave each
// time. What counts is in the day's entry (measurements.ts), as if it was typed in the form. The single tries, and what was
// skipped, are kept beside it, by day:
//
//   S.measureRounds = { '2026-12-24': { picked: ['waist', ...], spots: { waist: { tries: [84.2, 84.6] }, hips: { skipped: true } }, _ts } }
//
// Beside it, and not in the entry: a version that does not know them would drop them there at its next save. So the entry is
// what holds. The tries of a spot count only while they still make the value in it (triesOf); somebody may have corrected it
// in the form, on this device or another. A try is in cm, wherever it came from.
//
// docs/design/MEASURING.md
import {
  FLEXED_ARM_FIELDS,
  isFieldOn,
  measurementEntryHasValues,
  measurementValue,
  normalizeMeasurementsState,
  onePerDay,
  SHOWN_FIELDS,
  type MeasurementEntry,
  type MeasurementState
} from './measurements.ts'
import { reminderOf, type CheckinItem } from './checkin-reminder.ts'
import { daysBetween, noonOf } from './time.ts'
import type { ISODate, MeasureRound, Millis } from './model.ts'

/** What belongs together: picked and reminded of as one, measured left then right. */
export interface SpotGroup {
  id: string
  label: string
  keys: readonly string[]
  /** How often, in days, as the maintainer decided (#552). */
  every: number
}
const EVERY = 28
export const SPOT_GROUPS: readonly SpotGroup[] = [
  { id: 'neck', label: 'Neck', keys: ['neck'], every: EVERY },
  { id: 'chest', label: 'Chest', keys: ['chest'], every: EVERY },
  { id: 'waist', label: 'Waist', keys: ['waist'], every: 14 },
  { id: 'hips', label: 'Hips', keys: ['hips'], every: EVERY },
  { id: 'forearms', label: 'Forearms', keys: ['forearmLeft', 'forearmRight'], every: EVERY },
  { id: 'arms', label: 'Upper arms, relaxed', keys: ['upperArmLeft', 'upperArmRight'], every: EVERY },
  { id: 'flexed', label: 'Upper arms, flexed', keys: FLEXED_ARM_FIELDS.map(f => f.key), every: EVERY },
  { id: 'thighs', label: 'Thighs', keys: ['thighLeft', 'thighRight'], every: EVERY },
  { id: 'calves', label: 'Calves', keys: ['calfLeft', 'calfRight'], every: EVERY }
]
/** Every spot of a round, in its order. */
export const SPOT_KEYS: readonly string[] = SPOT_GROUPS.flatMap(g => g.keys)
export const spotLabel = (key: string): string => SHOWN_FIELDS.find(f => f.key === key)?.label ?? key

/** A round a few days early still counts as the next one, not as one nobody asked for. */
const EARLY = 3
/** Two tries further apart than this, in cm, ask for a third. */
export const APART_CM = 1
/** What a tape around a body can say, in cm: anything else is a slip of the finger. */
export const inTapeRange = (cm: number): boolean => cm >= 10 && cm <= 250

export interface RoundState extends MeasurementState {
  measureRounds?: Record<string, MeasureRound | undefined>
}

const tenth = (n: number): number => Math.round(n * 10) / 10

/** How far the furthest two are apart, in cm. */
export const spread = (tries: readonly number[]): number =>
  tries.length ? tenth(Math.max(...tries) - Math.min(...tries)) : 0

/** What the tries come to: the only one, the average of two, the middle one of three. */
export function resultOf(tries: readonly number[]): number | null {
  const [a, b] = tries
  if (a === undefined) return null
  if (b === undefined) return tenth(a)
  if (tries.length === 2) return tenth((a + b) / 2)
  return tenth([...tries].sort((x, y) => x - y)[Math.floor(tries.length / 2)] ?? a)
}

/** Whether another try is to come: a second one, and a third when those two are apart. */
export const wantsMore = (tries: readonly number[]): boolean =>
  tries.length < 2 || (tries.length === 2 && spread(tries) > APART_CM)

/** A day's measurements, also when they are still in several entries. */
export const entryOf = (S: RoundState, day: ISODate): MeasurementEntry | undefined =>
  onePerDay((S.measurements ?? []).filter(e => e.d === day))[0]

export const roundOf = (S: RoundState, day: ISODate): MeasureRound | null => S.measureRounds?.[day] ?? null

/** The single tries behind a day's value, or the value alone where it was typed in or corrected since. */
export function triesOf(S: RoundState, day: ISODate, key: string): number[] {
  const value = measurementValue(entryOf(S, day), key)
  if (value == null) return []
  const tries = (roundOf(S, day)?.spots?.[key]?.tries ?? []).filter(n => Number.isFinite(n))
  return resultOf(tries) === value ? tries : [value]
}

export type SpotState = 'done' | 'skipped' | 'open'
export interface RoundSpotView {
  key: string
  state: SpotState
  /** In cm. */
  value: number | null
}
/** The picked spots of a day's round and where each of them stands. Empty without a round. */
export function roundSpots(S: RoundState, day: ISODate): RoundSpotView[] {
  const round = roundOf(S, day)
  if (!round) return []
  const entry = entryOf(S, day)
  const picked = new Set(round.picked)
  return SPOT_KEYS.filter(k => picked.has(k)).map(key => {
    const value = measurementValue(entry, key)
    return { key, value, state: value != null ? 'done' : round.spots?.[key]?.skipped ? 'skipped' : 'open' }
  })
}
/** The next spot to measure after `key`, going round to the ones left open before it. */
export function nextOpen(spots: readonly RoundSpotView[], key: string | null = null): string | null {
  const at = spots.findIndex(s => s.key === key) + 1
  return [...spots.slice(at), ...spots.slice(0, at)].find(s => s.state === 'open')?.key ?? null
}

/** The last value of a spot before `day`. */
export function lastBefore(S: RoundState, key: string, day: ISODate): { d: ISODate; value: number } | null {
  let last: { d: ISODate; value: number } | null = null
  for (const e of S.measurements ?? []) {
    const value = e.d < day ? measurementValue(e, key) : null
    if (value != null && (!last || e.d >= last.d)) last = { d: e.d, value }
  }
  return last
}

/** The spots of a group that the form asks for; all of them when it asks for none. */
export function spotsOf(S: RoundState, g: SpotGroup): readonly string[] {
  const on = g.keys.filter(k => isFieldOn(S, k))
  return on.length ? on : g.keys
}
/** The spots a round of `day` starts with: what is due by then and not switched off in the form. All of those when nothing
    is due. */
export function dueSpots(S: RoundState, day: ISODate): string[] {
  const mine = SPOT_GROUPS.filter(g => g.keys.some(k => isFieldOn(S, k)))
  const due = mine.filter(g =>
    spotsOf(S, g).some(k => {
      const last = lastBefore(S, k, day)
      return !last || daysBetween(last.d, day) >= g.every - EARLY
    })
  )
  return (due.length ? due : mine).flatMap(g => spotsOf(S, g))
}

/** How long after its last value a round left open is still that round on the next day. */
const PAUSE_MS = 3 * 3_600_000
/** Whether a round of `day` is over: it goes on past midnight, not the next morning. */
export const isRoundOver = (S: RoundState, day: ISODate, today: ISODate, now: Millis): boolean =>
  day !== today && now - (roundOf(S, day)?._ts ?? 0) >= PAUSE_MS

// ---------------------------------------------------------------- the edits --
// Each changes the profile it is given, and leaves its measurements one entry a day.

type Rounds = Record<string, MeasureRound | undefined>
const editRound = (
  S: RoundState,
  day: ISODate,
  now: Millis,
  edit: (r: MeasureRound) => Pick<MeasureRound, 'picked' | 'spots'>
): void => {
  const rounds: Rounds = (S.measureRounds ??= {})
  const r = rounds[day]
  rounds[day] = { ...edit({ picked: r?.picked ?? [], spots: r?.spots ?? {}, _ts: now }), _ts: now }
}
// A spot that is measured or skipped is in the round, also when another device has deleted the round meanwhile.
const withSpot = (picked: readonly string[], key: string): string[] =>
  SPOT_KEYS.filter(k => k === key || picked.includes(k))

/** Starts the day's round with these spots, or puts them in place of the ones it had. What was measured stays. */
export function pickSpots(S: RoundState, day: ISODate, keys: readonly string[], now: Millis): void {
  const picked = SPOT_KEYS.filter(k => keys.includes(k))
  // Picked again is not skipped any more.
  editRound(S, day, now, r => ({
    ...r,
    picked,
    spots: Object.fromEntries(Object.entries(r.spots).filter(([, spot]) => !spot.skipped))
  }))
}

/** Keeps the tries of a spot, and what they come to as the day's value; none of them takes the value away again.
    `newId`: for the entry, when the day has none. */
export function saveTries(
  S: RoundState,
  day: ISODate,
  key: string,
  tries: readonly number[],
  { now, newId }: { now: Millis; newId: () => string }
): void {
  const value = resultOf(tries)
  normalizeMeasurementsState(S)
  const list = (S.measurements ??= [])
  let entry = list.find(e => e.d === day)
  if (!entry) {
    entry = { id: newId(), d: day, t: noonOf(day), other: [] }
    list.push(entry)
  }
  if (key.startsWith('other:')) {
    const id = key.slice(6)
    const item = entry.other.find(o => o.id === id)
    if (item) item.value = value
    else entry.other.push({ id, name: spotLabel(key), value })
  } else entry[key] = value
  entry.t = now
  if (!measurementEntryHasValues(entry) && !entry.note) S.measurements = list.filter(e => e.d !== day)
  editRound(S, day, now, r => {
    const { [key]: _was, ...spots } = r.spots
    return { picked: withSpot(r.picked, key), spots: tries.length ? { ...spots, [key]: { tries: [...tries] } } : spots }
  })
  normalizeMeasurementsState(S)
}

/** Leaves a spot out today. One that has a value keeps it. */
export function skipSpot(S: RoundState, day: ISODate, key: string, now: Millis): void {
  if (measurementValue(entryOf(S, day), key) != null) return
  editRound(S, day, now, r => ({ picked: withSpot(r.picked, key), spots: { ...r.spots, [key]: { skipped: true } } }))
}

/** A day's measurements were deleted, or put on another day: its round goes along. */
export function moveRound(S: RoundState, from: ISODate, to: ISODate | null): void {
  const rounds = S.measureRounds
  const round = rounds?.[from]
  if (!rounds || !round || from === to) return
  if (to) rounds[to] = round
  // oxlint-disable-next-line typescript/no-dynamic-delete -- the rounds are kept by day
  delete rounds[from]
}

// ------------------------------------------------------------- the reminder --

/** The check-in reminder's items with the schedule of the round in them: the waist every 2 weeks, the rest every 4. What
    else somebody set stays, and so does a spot that already has a schedule. */
export function withSchedule(
  S: Parameters<typeof reminderOf>[0],
  keys: readonly string[],
  since: ISODate
): Record<string, CheckinItem> {
  const items = { ...reminderOf(S).items }
  for (const g of SPOT_GROUPS) for (const k of g.keys) if (keys.includes(k)) items[k] ??= { every: g.every, since }
  return items
}
/** Whether these spots are reminded of already. */
export function isScheduled(S: Parameters<typeof reminderOf>[0], keys: readonly string[]): boolean {
  const r = reminderOf(S)
  return r.on && keys.every(k => !!r.items[k])
}
