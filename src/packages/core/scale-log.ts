// Weigh-ins of our own scale and of openScale's history, put into the log: which weigh-in is the same as one
// that is there, which of the two counts, and how to take it back. docs/design/SCALE.md has it in words.
//
// The log is the profile's own shape: a day of S.bodyweight with its readings (weigh-ins.ts), and one entry
// of S.bodyComp for each value (body-values.ts). A reading of ours has the id 's…' or 'o…' made from its
// moment, and a value that came with it the key '<reading id>-<kind>'.
import type { BodyCompRecord, ISODate, Millis, WeightUnit } from './model.ts'
import { BODY_KINDS, bodyValue, isBodyKind, type BodyKind, type BodyValues } from './body-values.ts'
import { DAY_MS, dayOf, instantAt, isDay, isInstant } from './time.ts'
import { LB_PER_KG } from './units.ts'
import {
  addWeighIn,
  allReadings,
  cleanTime,
  dailyModeOf,
  removeWeighIn,
  restoreWeighIn,
  settleDay,
  timeOf,
  type Reading,
  type StoredReading,
  type WeighInDay,
  type WeighInState,
  type WeighInUndo
} from './weigh-ins.ts'

/** Where a weigh-in of ours came from: the reading's `src`, and that of its values. */
export type ScaleSource = 'scale' | 'openscale'

/** One weigh-in to put into the log. */
export interface ScaleWeighIn {
  /** When somebody stood on the scale. */
  t: Millis
  kg: number
  src: ScaleSource
  /** Its day, where it is known already. Else the day at `t` in the zone this device is in now. */
  d?: ISODate
  values: BodyValues
}

/** What of the profile this is about. */
export interface WeighInLog extends WeighInState {
  unit?: WeightUnit
  bodyComp?: Record<string, BodyCompRecord | undefined>
}

/** A weight outside this is no person's weigh-in. */
export const KG_MIN = 20
export const KG_MAX = 400
/** Two readings this close together, of about the same weight, are one weigh-in. */
export const SAME_MS = 5 * 60_000
export const SAME_KG = 0.2
// The hub's copy of a value carries the very moment of the weigh-in it belongs to.
const SAME_MOMENT_MS = 1000
// Less than this is only another way of rounding.
const SAME_VALUE = 0.02

const round2 = (n: number): number => Math.round(n * 100) / 100

/** Whether two readings are of the same weigh-in. */
export const sameWeighIn = (a: { t: Millis; kg: number }, b: { t: Millis; kg: number }): boolean =>
  Math.abs(a.t - b.t) <= SAME_MS && round2(Math.abs(a.kg - b.kg)) <= SAME_KG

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

/** What a weigh-in changed in the log, for undoTaken. */
export interface Taken {
  readings: { d: ISODate; id: string; before: Reading | null }[]
  values: { key: string; before: BodyCompRecord | null }[]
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

interface Kept {
  d: ISODate
  id: string
  at: string | null
  t: Millis
  kg: number
  rank: number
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

/** When a reading was taken. One that was read in has its moment in `t`; a typed one only its minute. */
function momentOf(r: Reading & { d: ISODate }): Millis | null {
  const own = ourMoment(r)
  if (own) return own
  if (r.src && isInstant(r.t) && Math.abs(r.t - noonish(r.d)) < 2 * DAY_MS) return r.t
  const at = cleanTime(r.at)
  return at && isDay(r.d) ? instantAt(r.d, at) : null
}
/** One of ours has it in its id, where an edit or an Undo leaves it alone. */
function ourMoment(r: StoredReading): Millis | null {
  const t = isOurs(r.src) ? Number.parseInt(String(r.id).slice(1), 36) : NaN
  return isInstant(t) ? t : null
}
const noonish = (d: ISODate): Millis => (isDay(d) ? instantAt(d, '12:00') : NaN)

// Values that have no weigh-in's id in their key came from the hub.
const fromHub = (key: string): boolean => !key.includes('-')
const keyOf = (id: string, kind: BodyKind): string => id + '-' + kind

const idOf = (w: ScaleWeighIn): string => (w.src === 'scale' ? 's' : 'o') + w.t.toString(36)

/** One run of takeIn: the log being changed, and where everything in it is. */
class Run {
  readonly out: TakenIn = { readings: [], values: [], added: [], completed: 0, known: 0, removed: 0, refused: 0 }
  private readonly unit: WeightUnit
  private readonly mode: string
  private readonly kept = new ByTime<Kept>()
  private readonly ids = new Map<string, Kept>()
  private readonly fresh: WeighInDay[] = []
  private readonly gone = new Set<string>()
  private readonly hub = new Map<BodyKind, ByTime<{ t: Millis; key: string }>>()
  private readonly days = new Map<string, WeighInDay>()
  /** Values the hub brought that this run found right: a second weigh-in of the same minute says no more. */
  private readonly agreed = new Map<string, number>()
  private readonly log: WeighInLog
  private readonly o: TakeInOpts

  constructor(log: WeighInLog, o: TakeInOpts) {
    this.log = log
    this.o = o
    this.unit = log.unit === 'lb' ? 'lb' : 'kg'
    this.mode = dailyModeOf(log)
    for (const day of log.bodyweight ?? []) {
      if (!day) continue
      this.days.set(day.d, day)
      if (day.gone && typeof day.gone === 'object') for (const id of Object.keys(day.gone)) this.gone.add(id)
    }
    for (const r of allReadings(log.bodyweight)) {
      const kept = { d: r.d, id: r.id, at: r.at, kg: this.inKg(r.w), rank: rankOf(r.src), t: momentOf(r) ?? NaN }
      this.ids.set(kept.id, kept)
      if (kept.t) this.kept.add(kept)
    }
    for (const [key, v] of Object.entries(log.bodyComp ?? {}))
      if (v && fromHub(key) && isBodyKind(v.k) && isInstant(v.t)) this.hubOf(v.k).add({ t: v.t, key })
  }

  private inKg(w: number): number {
    return this.unit === 'lb' ? w / LB_PER_KG : w
  }
  private hubOf(kind: BodyKind): ByTime<{ t: Millis; key: string }> {
    let all = this.hub.get(kind)
    if (!all) this.hub.set(kind, (all = new ByTime()))
    return all
  }

  take(w: ScaleWeighIn): void {
    if (!isInstant(w.t) || !(w.kg >= KG_MIN && w.kg <= KG_MAX)) {
      this.out.refused++
      return
    }
    const id = idOf(w)
    const had = this.ids.get(id) ?? this.kept.near(w.t, k => sameWeighIn(k, w))
    if (had) {
      const weight = this.overwrite(had, w)
      const values = this.values(w, had, SAME_MS)
      if (weight || values) this.out.completed++
      else this.out.known++
      return
    }
    const d = w.d ?? dayOf(w.t)
    if (this.gone.has(id) || (!this.days.has(d) && Number(this.o.deletedAt?.(d)) > w.t)) {
      this.out.removed++
      return
    }
    const kept = { d, id, at: timeOf(w.t), t: w.t, kg: w.kg, rank: rankOf(w.src) }
    this.write(kept, w)
    this.kept.add(kept)
    this.ids.set(id, kept)
    this.out.readings.push({ d, id, before: null })
    this.out.added.push(w)
    this.values(w, kept, SAME_MOMENT_MS)
  }

  /** Puts the new days in their place. */
  done(): TakenIn {
    if (this.fresh.length)
      this.log.bodyweight = [...(this.log.bodyweight ?? []), ...this.fresh].sort((a, b) =>
        (a?.d ?? '') < (b?.d ?? '') ? -1 : 1
      )
    return this.out
  }

  /** A better source counts; so does our scale speaking again, about the weigh-in it just gave. */
  private wins(w: ScaleWeighIn, over: number): boolean {
    const rank = rankOf(w.src)
    return rank > over || (rank === over && w.src === 'scale')
  }

  private write(kept: Kept, w: ScaleWeighIn): void {
    const inUnit = this.unit === 'lb' ? w.kg * LB_PER_KG : w.kg
    // Beside the log, on this day alone: with years of history, looking for it each time takes seconds.
    const had = this.days.get(kept.d)
    const one: WeighInLog = { bodyweight: had ? [had] : [] }
    addWeighIn(one, { d: kept.d, at: kept.at, w: inUnit, t: kept.t, id: kept.id, src: w.src }, this.mode)
    const day = one.bodyweight?.[0]
    if (had || !day) return
    this.days.set(kept.d, day)
    this.fresh.push(day)
  }

  private overwrite(kept: Kept, w: ScaleWeighIn): boolean {
    const before = allReadings([this.days.get(kept.d) ?? null]).find(r => r.id === kept.id)
    if (!before || !this.wins(w, kept.rank)) return false
    const same = Math.round((this.unit === 'lb' ? w.kg * LB_PER_KG : w.kg) * 10) === Math.round(before.w * 10)
    kept.rank = rankOf(w.src)
    if (same) return false
    const { d, ...reading } = before
    this.out.readings.push({ d, id: kept.id, before: reading })
    this.write(kept, w)
    kept.kg = w.kg
    return true
  }

  /** Puts the values with the weigh-in `kept`. Those of the hub's copy, up to `within` away, are the same ones. */
  private values(w: ScaleWeighIn, kept: Kept, within: number): boolean {
    let changed = false
    const comp: NonNullable<WeighInLog['bodyComp']> = this.log.bodyComp ?? {}
    for (const [kind, v] of Object.entries(w.values) as [BodyKind, number][]) {
      const own = keyOf(kept.id, kind)
      const copy = comp[own] ? null : this.hubOf(kind).near(w.t, x => Math.abs(x.t - w.t) <= within)
      const key = copy?.key ?? own
      const was = comp[key]
      if (was) {
        if (!this.wins(w, this.agreed.get(key) ?? (was.src ? rankOf(was.src) : 0))) continue
        this.agreed.set(key, rankOf(w.src))
        if (Math.abs(was.v - v) <= SAME_VALUE) continue
      }
      this.out.values.push({ key, before: was ?? null })
      comp[key] = { ...(was ?? { k: kind, t: w.t, d: kept.d }), k: kind, v, src: w.src, _ts: this.o.now ?? Date.now() }
      changed = true
    }
    if (changed) this.log.bodyComp = comp
    return changed
  }
}

interface TakeInOpts {
  now?: Millis
  /** When this day's weigh-ins were deleted in ForkLift, if they were. */
  deletedAt?: (day: ISODate) => Millis | undefined
}

/**
 * Puts weigh-ins of ours into the log (mutated), each once, however often it is asked. One that is there
 * already, whoever wrote it, gets what it lacks, and is corrected when ours is the better source.
 * To see what would happen, run it on a copy.
 */
export function takeIn(log: WeighInLog, weighIns: readonly ScaleWeighIn[], o: TakeInOpts = {}): TakenIn {
  const run = new Run(log, o)
  for (const w of [...weighIns].sort((a, b) => a.t - b.t)) run.take(w)
  return run.done()
}

/**
 * Takes it back: everything as it was before. No trace of a removal is kept, so the same weigh-in may
 * come again. What was changed by hand since stays.
 */
export function undoTaken(log: WeighInLog, taken: Taken): void {
  const mode = dailyModeOf(log)
  for (const { d, id, before } of [...taken.readings].reverse()) {
    const day = log.bodyweight?.find(b => b?.d === d)
    const now = day?.ins?.find(r => String(r?.id) === id)
    if (!day?.ins || !now?.src) continue
    day.ins = day.ins.flatMap((r): StoredReading[] => (r !== now ? [r] : before ? [before] : []))
    if (!settleDay(day, mode, { absorb: false })) log.bodyweight = log.bodyweight?.filter(b => b !== day) ?? []
  }
  for (const { key, before } of [...taken.values].reverse()) {
    if (!log.bodyComp?.[key]) continue
    if (before) log.bodyComp[key] = before
    else Reflect.deleteProperty(log.bodyComp, key)
  }
}

/* ---- a weigh-in changed by hand, in the list of weigh-ins ---- */

/** What removeWithValues took, for restoreWithValues. */
export type WithValuesUndo = WeighInUndo & { values: Record<string, BodyCompRecord> }

/** removeWeighIn, and with it the values our scale gave: they are of the person who was on it. */
export function removeWithValues(log: WeighInLog, d: ISODate, id: string, now?: Millis): WithValuesUndo | null {
  const undo = removeWeighIn(log, d, id, now)
  if (!undo) return null
  const values: Record<string, BodyCompRecord> = {}
  for (const k of BODY_KINDS) {
    const key = keyOf(id, k)
    const v = log.bodyComp?.[key]
    if (!v || !log.bodyComp) continue
    values[key] = v
    Reflect.deleteProperty(log.bodyComp, key)
  }
  return { ...undo, values }
}
export function restoreWithValues(log: WeighInLog, undo: WithValuesUndo | null | undefined, now?: Millis): boolean {
  if (!undo || !restoreWeighIn(log, undo, now)) return false
  if (Object.keys(undo.values).length) log.bodyComp = { ...log.bodyComp, ...undo.values }
  return true
}

/** A weigh-in was given another day or time: its values go along. */
export function moveValues(log: WeighInLog, id: string, d: ISODate, at: string | null): void {
  for (const k of BODY_KINDS) {
    const key = keyOf(id, k)
    const v = log.bodyComp?.[key]
    if (v && log.bodyComp) log.bodyComp[key] = { ...v, d, t: at ? instantAt(d, at) : v.t, _ts: Date.now() }
  }
}

/* ---- the health hub, coming after us ---- */

/** Whether a weigh-in read from the hub is one our scale or openScale's history gave already. */
export function isOursAlready(log: WeighInLog, seen: { t: Millis; kg: number }): boolean {
  const around = new Set([dayOf(seen.t - SAME_MS), dayOf(seen.t), dayOf(seen.t + SAME_MS)])
  // The day of ours was decided where we were then, which can be one off.
  const days = log.bodyweight?.filter(b => b && (around.has(b.d) || b.ins?.some(r => r && near(ourMoment(r), seen.t))))
  return allReadings(days).some(r => {
    const kg = log.unit === 'lb' ? r.w / LB_PER_KG : r.w
    const t = ourMoment(r)
    return t !== null && sameWeighIn({ t, kg }, seen)
  })
}
/** Whether a reading or a value came from our scale or from openScale's history. */
export const isOurs = (src: unknown): boolean => src === 'scale' || src === 'openscale'
const near = (a: Millis | null, b: Millis): boolean => a !== null && Math.abs(a - b) <= SAME_MS
