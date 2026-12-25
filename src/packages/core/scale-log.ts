// Weigh-ins of our own scale and of openScale's history, put into the log: which weigh-in is the same as one
// that is there, which of the two counts, and how to take it back. docs/design/SCALE.md has it in words.
//
// The log is S.bodyweight (weigh-ins.ts). What is ours in it:
//
//   - a reading's id is 's…' (our scale) or 'o…' (openScale) and its moment, unless it was here already;
//   - `seen: { t, kg }`, when it was taken and what the scale said, and `body`, the values it gave with it. A weight
//     that was typed has both too, once a scale gave the same weigh-in.
//
// The health hub's copies of those values (S.bodyComp) go, since each is kept once.
import type { BodyCompRecord, ISODate, Millis, WeightUnit } from './model.ts'
import { BODY_KINDS, bodyValue, isBodyKind, type BodyKind, type BodyValues } from './body-values.ts'
import { addDays, dayOf, isDay, isInstant } from './time.ts'
import { LB_PER_KG } from './units.ts'
import {
  allReadings,
  dailyModeOf,
  measured,
  putDays,
  readingAt,
  readingRecords,
  SAME_MS,
  sameWeighIn,
  timeOf,
  wasRemoved,
  type Reading,
  type Seen,
  type StoredReading,
  type WeighInDay,
  type WeighInState
} from './weigh-ins.ts'

/** Where a weigh-in of ours came from: the reading's `src`. */
export type ScaleSource = 'scale' | 'openscale'
/** Whether a reading came from our scale or from openScale's history. */
export const isOurs = (src: unknown): boolean => src === 'scale' || src === 'openscale'

/** One weigh-in to put into the log. */
export interface ScaleWeighIn {
  /** When somebody stood on the scale. */
  t: Millis
  kg: number
  src: ScaleSource
  values: BodyValues
}

/** What of the profile this is about. */
export interface WeighInLog extends WeighInState {
  bodyComp?: Record<string, BodyCompRecord | undefined>
}

/** A weight outside this is no person's weigh-in. */
export const KG_MIN = 20
export const KG_MAX = 400
// The hub's copy of a value carries the very moment of the weigh-in it belongs to.
const SAME_MOMENT_MS = 1000
// Less than this is only another way of rounding.
const SAME_VALUE = 0.02

/**
 * What a scale of ours gives, as it is kept. The water comes in % and is kept in kg, as the health hub
 * has it. BMI is not kept: it follows from the weight and the height.
 */
export function scaleValues(r: {
  kg: number
  ohm: number
  body?: { [K in 'fat' | 'water' | 'muscle' | 'bone' | 'lean' | 'bmr']?: number }
}): BodyValues {
  const b = r.body ?? {}
  return cleaned({
    fat: b.fat,
    lean: b.lean,
    bone: b.bone,
    water: b.water === undefined ? undefined : (r.kg * b.water) / 100,
    bmr: b.bmr,
    muscle: b.muscle,
    ohm: r.ohm
  })
}
/** Only what a body can have, rounded as it is kept. */
export function cleaned(values: { [K in BodyKind]?: number | undefined }): BodyValues {
  const out: BodyValues = {}
  for (const k of BODY_KINDS) {
    const v = bodyValue(k, values[k])
    if (v !== null) out[k] = v
  }
  return out
}

/* ---- who wins ---- */

// A weight typed or corrected by hand always stays. Then our own scale, then what openScale kept of the
// same scale, then what came through the health hub.
const TYPED = 3
const rankOf = (src: unknown): number => (src ? (src === 'scale' ? 2 : src === 'openscale' ? 1 : 0) : TYPED)
/** A better source counts; so does our scale speaking again, about the weigh-in it just gave. */
const wins = (src: ScaleSource, over: unknown): boolean =>
  rankOf(src) > rankOf(over) || (src === 'scale' && over === 'scale')

/** What a weigh-in changed in the log, for undoTaken. */
export interface Taken {
  /** The unit of the readings in it. */
  unit: WeightUnit
  /** Each reading that was changed, as it was before, null for a new one, and as it was left. */
  readings: { id: string; before: StoredReading | null; after: StoredReading }[]
  /** The hub's copies of values that are on a weigh-in now, with the id of that. */
  copies: { key: string; was: BodyCompRecord; id: string }[]
}
export interface TakenIn extends Taken {
  /** New weigh-ins. */
  added: ScaleWeighIn[]
  /** Here already, and got a value or a weight. */
  completed: number
  /** Here already, with nothing to add. */
  known: number
  /** Removed in ForkLift, so they stay away. */
  removed: number
  /** No weigh-in at all: a weight or a time that can't be. */
  refused: number
}

/** Things by their moment, found again by one near it. */
class ByTime<T extends { t: Millis }> {
  private readonly at = new Map<number, T[]>()
  add(x: T): void {
    const i = Math.floor(x.t / SAME_MS)
    const had = this.at.get(i)
    if (had) had.push(x)
    else this.at.set(i, [x])
  }
  /** The nearest that fits, within SAME_MS. */
  near(t: Millis, fits: (x: T) => boolean): T | null {
    const i = Math.floor(t / SAME_MS)
    let best: T | null = null
    for (const j of [i - 1, i, i + 1])
      for (const x of this.at.get(j) ?? []) if (fits(x) && (!best || Math.abs(x.t - t) < Math.abs(best.t - t))) best = x
    return best
  }
}

/** The readings of a log by id, and those that were changed put back into it in one go: one after the other, years of them
    take seconds. */
class Readings {
  private readonly log: WeighInLog
  private readonly days = new Map<ISODate, Map<string, StoredReading>>()
  private readonly dayOf = new Map<string, ISODate>()
  private readonly changed = new Set<ISODate>()

  constructor(log: WeighInLog) {
    this.log = log
    for (const { id, data } of readingRecords(log.bodyweight ?? [])) {
      const r = data as StoredReading | null
      if (typeof r?.d === 'string') this.put(id, r.d, r)
    }
  }
  private put(id: string, d: ISODate, r: StoredReading): void {
    const day = this.days.get(d)
    if (day) day.set(id, r)
    else this.days.set(d, new Map([[id, r]]))
    this.dayOf.set(id, d)
  }
  get(id: string): StoredReading | undefined {
    return this.days.get(this.dayOf.get(id) ?? '')?.get(id)
  }
  /** Adds a reading, or puts it in place of the one with its id. */
  set(r: StoredReading & { id: string; d: ISODate }): void {
    const { id, d } = r
    this.put(id, d, r)
    this.changed.add(d)
  }
  remove(id: string): void {
    const d = this.dayOf.get(id)
    if (d === undefined) return
    this.days.get(d)?.delete(id)
    this.dayOf.delete(id)
    this.changed.add(d)
  }
  write(): void {
    if (this.changed.size)
      putDays(
        this.log,
        new Map([...this.changed].map(d => [d, [...(this.days.get(d)?.values() ?? [])]])),
        dailyModeOf(this.log)
      )
  }
}

interface TakeInOpts {
  /** When all of this day's weigh-ins were deleted in ForkLift, where the log itself does not say which. */
  deletedAt?: (day: ISODate) => Millis | undefined
  /** Somebody asks for it: also one that was removed. */
  again?: boolean
}
/** A weigh-in of the log, by what was measured. */
interface Kept extends Seen {
  id: string
  /** By a scale, and not only its minute. */
  exact: boolean
}
const idOf = (src: ScaleSource, t: Millis): string => (src === 'scale' ? 's' : 'o') + t.toString(36)
/** Whether a weigh-in of our scale was deleted in the log since, also under the id of the one it was put on. */
export const isDeleted = (log: WeighInLog, w: Seen): boolean =>
  Object.hasOwn(log.weighInsGone ?? {}, idOf('scale', w.t)) || wasRemoved(log, w)

/** One run of takeIn: the log being changed, and where everything in it is. */
class Run {
  readonly out: TakenIn
  private readonly unit: WeightUnit
  private readonly readings: Readings
  private readonly kept = new ByTime<Kept>()
  /** Each reading by what it says last: one that took ours is held against that alone, now as at the next import. */
  private readonly latest = new Map<string, Kept>()
  private readonly copies = new ByTime<{ t: Millis; key: string; k: BodyKind; was: BodyCompRecord }>()
  private readonly dropped = new Set<string>()
  private readonly log: WeighInLog
  private readonly o: TakeInOpts

  constructor(log: WeighInLog, o: TakeInOpts) {
    this.log = log
    this.o = o
    this.unit = log.unit === 'lb' ? 'lb' : 'kg'
    this.out = {
      unit: this.unit,
      readings: [],
      copies: [],
      added: [],
      completed: 0,
      known: 0,
      removed: 0,
      refused: 0
    }
    this.readings = new Readings(log)
    for (const r of allReadings(log.bodyweight)) {
      const seen = measured(r, this.unit)
      if (seen) this.keep({ ...seen, id: r.id, exact: !!r.seen })
    }
    for (const [key, v] of Object.entries(log.bodyComp ?? {}))
      if (v && isBodyKind(v.k) && isInstant(v.t)) this.copies.add({ t: v.t, key, k: v.k, was: v })
  }

  private keep(k: Kept): void {
    this.kept.add(k)
    this.latest.set(k.id, k)
  }

  take(w: ScaleWeighIn): void {
    if (!isInstant(w.t) || !(w.kg >= KG_MIN && w.kg <= KG_MAX)) {
      this.out.refused++
      return
    }
    const id = idOf(w.src, w.t)
    const near = this.kept.near(
      w.t,
      k => this.latest.get(k.id) === k && ((k.exact && k.t === w.t) || sameWeighIn(k, w))
    )
    const had = this.readings.get(id) ? id : near?.id
    if (had !== undefined) {
      if (this.complete(had, w, near?.t ?? w.t)) this.out.completed++
      else this.out.known++
      return
    }
    if (!this.o.again && this.wasRemoved(w, id)) {
      this.out.removed++
      return
    }
    const r = { id, d: dayOf(w.t), at: timeOf(w.t), ...this.weightOf(w) }
    this.put(Object.keys(w.values).length ? { ...r, body: w.values } : r, null, w, w.t)
    this.out.added.push(w)
  }

  private weightOf({ t, kg, src }: ScaleWeighIn) {
    const w = Math.round((this.unit === 'lb' ? kg * LB_PER_KG : kg) * 10) / 10
    return { w, t, src, seen: { t, kg } }
  }
  private wasRemoved(w: ScaleWeighIn, id: string): boolean {
    if (Object.hasOwn(this.log.weighInsGone ?? {}, id) || wasRemoved(this.log, w)) return true
    return Number(this.o.deletedAt?.(dayOf(w.t))) > w.t
  }

  /** Here already: it gets what it lacks, and is corrected where ours is the better source. Whether that told anything new. */
  private complete(id: string, w: ScaleWeighIn, near: Millis): boolean {
    const before = this.readings.get(id)
    if (!before) return false
    const better = wins(w.src, before.src)
    const had = before.body ?? {}
    // Of two that openScale has of one minute, the first counts.
    const says = (Object.entries(w.values) as [BodyKind, number][]).filter(([k, v]) => {
      const was = had[k]
      return was === undefined || (w.src === 'scale' && Math.abs(was - v) > SAME_VALUE)
    })
    const own = this.weightOf(w)
    const isNews = says.length > 0 || (better && own.w !== before.w)
    // Taken for ours from here on, also with nothing to add: or the next one of these minutes would be held against it.
    if (!isNews && !(better && before.src !== w.src)) return false
    const body = { ...had, ...Object.fromEntries(says) }
    const next = {
      ...before,
      id,
      d: before.d ?? dayOf(w.t),
      ...(better ? own : before.seen ? {} : { seen: own.seen }),
      ...(Object.keys(body).length ? { body } : {})
    }
    this.put(next, before, w, near)
    return isNews
  }

  private put(
    r: StoredReading & { id: string; d: ISODate },
    before: StoredReading | null,
    w: ScaleWeighIn,
    near: Millis
  ): void {
    this.readings.set(r)
    this.out.readings.push({ id: r.id, before, after: r })
    const { seen } = r
    if (seen) this.keep({ ...seen, id: r.id, exact: true })
    this.isBack(r.id, w)
    for (const k of Object.keys(w.values) as BodyKind[]) for (const t of new Set([w.t, near])) this.dropCopy(k, t, r.id)
  }
  private dropCopy(k: BodyKind, t: Millis, id: string): void {
    const c = this.copies.near(t, x => x.k === k && !this.dropped.has(x.key) && Math.abs(x.t - t) <= SAME_MOMENT_MS)
    if (!c) return
    this.dropped.add(c.key)
    this.out.copies.push({ key: c.key, was: c.was, id })
  }
  /** Puts all of it into the log. */
  done(): TakenIn {
    this.readings.write()
    if (this.dropped.size) this.log.bodyComp = without(this.log.bodyComp ?? {}, key => this.dropped.has(key))
    return this.out
  }
  /** It is not a deleted one any longer. */
  private isBack(id: string, w: Seen): void {
    const gone = this.log.weighInsGone
    if (!gone || (!this.o.again && !Object.hasOwn(gone, id))) return
    const left = without(gone, (key, g) => key === id || wasRemoved({ weighInsGone: { [key]: g } }, w))
    if (Object.keys(left).length < Object.keys(gone).length) this.log.weighInsGone = left
  }
}
const without = <T>(map: Record<string, T>, drop: (key: string, v: T) => boolean): Record<string, T> =>
  Object.fromEntries(Object.entries(map).filter(([key, v]) => !drop(key, v)))

/**
 * Puts weigh-ins of ours into the log (mutated, what is in it is not), each once, however often it is asked. One that is
 * there already, whoever wrote it, gets what it lacks, and is corrected when ours is the better source.
 * To see what would happen, run it on `{ ...log }`.
 */
export function takeIn(log: WeighInLog, weighIns: readonly ScaleWeighIn[], o: TakeInOpts = {}): TakenIn {
  const run = new Run(log, o)
  for (const w of [...weighIns].sort((a, b) => a.t - b.t)) run.take(w)
  return run.done()
}

/** Whether what a scale said on a reading is still what was written there. */
const saysAs = (now: StoredReading, was: StoredReading): boolean =>
  now.seen?.t === was.seen?.t &&
  now.seen?.kg === was.seen?.kg &&
  (!now.src || now.src === was.src) &&
  BODY_KINDS.every(k => now.body?.[k] === was.body?.[k])

/**
 * Takes it back: everything as it was before. What was changed since, by hand or by the scale, stays. `goneAt`: what was
 * new counts as deleted then, so that no copy of it comes from the health hub. Without it, it may come again.
 */
export function undoTaken(log: WeighInLog, taken: Taken, goneAt?: Millis): void {
  const readings = new Readings(log)
  const unit = log.unit === 'lb' ? 'lb' : 'kg'
  // The profile may have been switched to the other unit since.
  const turned = (w: number): number =>
    unit === taken.unit ? w : Math.round((unit === 'lb' ? w * LB_PER_KG : w / LB_PER_KG) * 10) / 10
  const gone: NonNullable<WeighInLog['weighInsGone']> = {}
  const undone = new Set<string>()
  for (const { id, before, after } of [...taken.readings].reverse()) {
    const now = readings.get(id)
    if (!now?.d || !saysAs(now, after)) continue
    if (before && !before.src) {
      // The weight is the typed one, however it was changed since. Only what the scale said goes.
      const { seen: _, body: __, ...typed } = now
      const { seen, body } = before
      readings.set({ ...typed, id, d: now.d, ...(seen ? { seen } : {}), ...(body ? { body } : {}) })
      undone.add(id)
    } else if (now.src && before) {
      readings.set({ ...before, id, d: before.d ?? now.d, w: turned(before.w) })
      undone.add(id)
    } else if (now.src) {
      readings.remove(id)
      if (goneAt === undefined) undone.add(id)
      else gone[id] = { ...now.seen, _ts: goneAt }
    }
  }
  readings.write()
  if (Object.keys(gone).length) log.weighInsGone = { ...log.weighInsGone, ...gone }
  // Those of a weigh-in that stays, or that is deleted now, stay away with it.
  const back = taken.copies.filter(c => undone.has(c.id) && !log.bodyComp?.[c.key]).map(c => [c.key, c.was] as const)
  if (back.length) log.bodyComp = { ...log.bodyComp, ...Object.fromEntries(back) }
}

/** What a scale said of the body on a day. `ours`: which of it came with a weigh-in here, and not from the health hub. */
export interface BodyDay {
  d: ISODate
  values: BodyValues
  ours: { [K in BodyKind]?: boolean }
}
interface Said {
  v: number
  ours: boolean
}
/** The one of a day's values, in their order, that the profile's daily value picks. */
function pickOf(log: WeighInLog): (had: readonly Said[]) => Said | undefined {
  const mode = dailyModeOf(log)
  return had => {
    const first = had[0]
    if (mode !== 'avg' || !first) return mode === 'last' ? had.at(-1) : first
    const same = had.filter(x => x.ours === first.ours)
    return { v: Math.round((same.reduce((sum, x) => sum + x.v, 0) / same.length) * 100) / 100, ours: first.ours }
  }
}
/**
 * What a scale said of the body besides the weight, by day, oldest first. Of several on a day, the one that the profile's
 * daily value picks: the first, the last or the average (of those from the first
 * one's source). packages/db/body.ts `bodyDays`, for the server's queries, always takes the first.
 */
export function bodyDaysOf(log: WeighInLog): BodyDay[] {
  const all = Object.values(log.bodyComp ?? {}).flatMap(v =>
    v && isBodyKind(v.k) && v.d && isDay(v.d) && isInstant(v.t)
      ? [{ d: v.d, t: v.t, values: { [v.k]: v.v }, ours: false }]
      : []
  )
  for (const r of allReadings(log.bodyweight))
    if (r.body && isDay(r.d)) all.push({ d: r.d, t: r.seen?.t ?? r.t ?? 0, values: r.body, ours: true })
  all.sort((a, b) => a.t - b.t)
  const pick = pickOf(log)
  const days = new Map<ISODate, Map<BodyKind, Said[]>>()
  for (const { d, values, ours } of all) {
    const day = days.get(d) ?? new Map<BodyKind, Said[]>()
    days.set(d, day)
    for (const k of BODY_KINDS) {
      const v = bodyValue(k, values[k])
      if (v !== null) day.set(k, [...(day.get(k) ?? []), { v, ours }])
    }
  }
  return [...days]
    .map(([d, kinds]) => {
      const out: BodyDay = { d, values: {}, ours: {} }
      for (const [k, had] of kinds) {
        const one = pick(had)
        if (!one) continue
        out.values[k] = one.v
        out.ours[k] = one.ours
      }
      return out
    })
    .sort((a, b) => (a.d < b.d ? -1 : 1))
}

/**
 * The day a weigh-in of our scale is kept under, wherever it went: onto a reading from before midnight, or moved by hand. Not
 * worked out from its moment, which is another day in another time zone; only for one that is not in the log.
 */
export function dayOfWeighIn(log: WeighInLog, w: Seen): ISODate {
  const all = allReadings(log.bodyweight).filter(r => isDay(r.d))
  const own = all.find(r => r.id === idOf('scale', w.t) || r.seen?.t === w.t)
  if (own) return own.d
  // On one that a scale gave before, a moment earlier.
  const near = all.flatMap(r => {
    const seen = measured(r, log.unit)
    return seen && sameWeighIn(seen, w) ? [{ d: r.d, off: Math.abs(seen.t - w.t) }] : []
  })
  return near.sort((a, b) => a.off - b.off)[0]?.d ?? dayOf(w.t)
}

/** What a weigh-in is held against: a day with a weight, as the app takes it. */
export interface DayBefore {
  d: ISODate
  /** In the profile's unit. */
  w: number
  /** What a scale of ours or openScale's history said that day. Not what came through the health hub: another formula. */
  values: BodyValues
  /** The body water in %, as a scale says it. */
  waterPct?: number
}
/** The last day before `d` that has a weight; null when there is none. */
export function dayBefore(log: WeighInLog, d: ISODate): DayBefore | null {
  let day: WeighInDay | null = null
  for (const b of log.bodyweight ?? [])
    if (b && isDay(b.d) && b.d < d && Number(b.w) > 0 && (!day || b.d > day.d)) day = b
  if (!day) return null
  const on = day.d
  const bodyComp = Object.fromEntries(Object.entries(log.bodyComp ?? {}).filter(([, v]) => v?.d === on))
  const said = bodyDaysOf({ ...log, bodyweight: [day], bodyComp })[0]
  const values = Object.fromEntries(Object.entries(said?.values ?? {}).filter(([k]) => said?.ours[k as BodyKind]))
  const out: DayBefore = { d: on, w: Number(day.w), values }
  if (values.water === undefined) return out
  // Each against the weight it was measured with, which need not be the one that counts for the day.
  const shares = allReadings([day])
    .map(r => ({ t: r.seen?.t ?? r.t ?? 0, water: bodyValue('water', r.body?.water), kg: measured(r, log.unit)?.kg }))
    .sort((a, b) => a.t - b.t)
    .flatMap(x => (x.water !== null && x.kg ? [{ v: (x.water / x.kg) * 100, ours: true }] : []))
  const share = pickOf(log)(shares)
  return share ? { ...out, waterPct: share.v } : out
}

/** What a scale said with one weigh-in. `hub`: which of it came through the health hub. */
export interface SaidWith {
  values: BodyValues
  hub: BodyKind[]
}
/** The values that came through the health hub, each with that day's weigh-in nearest to its moment, the nearest first. */
function hubValues(log: WeighInLog): { id: string; k: BodyKind; v: number }[] {
  const days = new Map<ISODate, { id: string; t: Millis }[]>()
  for (const r of allReadings(log.bodyweight))
    if (isDay(r.d))
      days.set(r.d, [...(days.get(r.d) ?? []), { id: r.id, t: measured(r, log.unit)?.t ?? readingAt(r.d, r.at) }])
  const isHere = valuesHere(log)
  return Object.values(log.bodyComp ?? {})
    .flatMap(c => {
      if (!c?.d || !isBodyKind(c.k) || !isInstant(c.t) || isHere(c.k, c.t)) return []
      const { k, t } = c
      const v = bodyValue(k, c.v)
      const near = (days.get(c.d) ?? [])
        .map(x => ({ id: x.id, off: Math.abs(x.t - t) }))
        .sort((a, b) => a.off - b.off)[0]
      return near && v !== null ? [{ ...near, k, v }] : []
    })
    .sort((a, b) => a.off - b.off)
}
/**
 * What a scale said with each weigh-in, by the reading's id. A value that came through the health hub has only its moment, so
 * it goes to that day's weigh-in nearest to it, unless that one has a value of its own, or it came with a deleted one.
 */
export function saidWith(log: WeighInLog): Map<string, SaidWith> {
  const out = new Map<string, SaidWith>()
  for (const r of allReadings(log.bodyweight)) {
    const values = cleaned(r.body ?? {})
    if (Object.keys(values).length) out.set(r.id, { values, hub: [] })
  }
  for (const { id, k, v } of hubValues(log)) {
    const { values, hub } = out.get(id) ?? { values: {}, hub: [] }
    if (values[k] === undefined) out.set(id, { values: { ...values, [k]: v }, hub: [...hub, k] })
  }
  return out
}

/* ---- the health hub, coming after us ---- */

/** Tells of a weigh-in from the hub whether it is one that was typed here, or that a scale of ours or openScale's history
    gave, also when it was corrected since. */
export function weighInsHere(log: WeighInLog): (hub: Seen) => boolean {
  const byScale = new ByTime<Seen>()
  const typed = new Map<ISODate, Reading[]>()
  for (const r of allReadings(log.bodyweight)) {
    const seen = r.seen && measured(r, log.unit)
    if (seen) byScale.add(seen)
    else if (!r.src) typed.set(r.d, [...(typed.get(r.d) ?? []), r])
  }
  return hub => {
    if (byScale.near(hub.t, x => sameWeighIn(x, hub))) return true
    const day = dayOf(hub.t)
    return [addDays(day, -1), day, addDays(day, 1)].some(d =>
      typed.get(d)?.some(r => {
        const seen = measured(r, log.unit)
        return seen !== null && sameWeighIn(seen, hub)
      })
    )
  }
}

/** Tells of a value from the hub whether it belongs to a weigh-in that has one of its own, or that was deleted. */
export function valuesHere(
  log: WeighInLog,
  deletedAt?: TakeInOpts['deletedAt']
): (kind: BodyKind, t: Millis) => boolean {
  const all = new ByTime<{ t: Millis; body: BodyValues | null; gone?: true }>()
  for (const r of allReadings(log.bodyweight)) {
    const t = r.seen?.t ?? (r.src ? r.t : undefined)
    if (isInstant(t)) all.add({ t, body: r.body ?? null })
  }
  for (const g of Object.values(log.weighInsGone ?? {}))
    if (isInstant(g?.t)) all.add({ t: g.t, body: null, gone: true })
  // The nearest weigh-in is the one it was measured with. One that is here counts before one of that moment that was deleted.
  return (kind, t) => {
    if (Number(deletedAt?.(dayOf(t))) > t) return true
    const at = all.near(t, x => !x.gone) ?? all.near(t, () => true)
    const deleted = all.near(t, x => x.gone === true)
    const own = deleted && at && Math.abs(deleted.t - t) < Math.abs(at.t - t) ? deleted : at
    return !!own && (own.gone === true || own.body?.[kind] !== undefined)
  }
}
