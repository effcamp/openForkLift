// What ForkLift takes back from the phone's health hub (#544, #127): Health Connect. Two
// things, each behind its own switch in Settings:
//
//   - the heart rate during a finished workout, per set and for the session (lib/heart-rate.ts
//     works out which samples belong to which set), for every watch that saves to the hub;
//   - weigh-ins other apps saved there (a smart scale's, Garmin's, Withings', Samsung's...).
//
// Pure: lib/health-sync.ts reads the hub and hands the records over; this decides what goes into
// the log. The rules:
//   - a set that already has a heart rate keeps it (measured live during the set);
//   - a weigh-in read in joins the day's others with its own time (core/weigh-ins.ts), never
//     replacing one typed into ForkLift; the daily-value setting picks the day's number;
//   - one that was typed, or that our own scale or openScale's history gave, is left out, its values
//     included (core/scale-log.ts);
//   - ForkLift's own records in the hub (what it wrote there itself) are never read back as new;
//   - an imported weigh-in carries `src` and is never written back to the hub (no ping-pong:
//     lib/health-connect.ts healthRecords leaves it out).
import { hrFromSamples, sanitizeHr } from './heart-rate.ts'
import { deletedIn, type Deleted } from './health-connect.ts'
import { isoOf } from '@forklift/core/format'
import {
  addWeighIn,
  allReadings,
  readingsOf,
  timeOf,
  hashId,
  wasRemoved,
  type StoredReading,
  type WeighInDay,
  type WeighInState
} from '@forklift/core/weigh-ins'
import { BODY_KINDS as KINDS, bodyValue, isBodyKind } from '@forklift/core/body-values'
import { KG_MAX, KG_MIN, valuesHere, weighInsHere } from '@forklift/core/scale-log'
import type { BodyCompRecord, State, Workout } from '@forklift/core/model'
import { DAY_MS, addDays } from '@forklift/core/time'

/** A record read from the health hub, before it is checked (HealthRead.java). */
export interface HubRecord {
  id?: string | null
  t?: unknown
  kg?: unknown
  v?: unknown
  kind?: string
  clientId?: unknown
  origin?: unknown
}
/** The phone file's old body store: per kind, readings oldest first. */
export interface BodyPoint {
  t: number
  v: number
  id?: string
}
export type BodyStore = Record<string, BodyPoint[]>
type Profile = Partial<State> & WeighInState

export const LB_PER_KG = 2.2046226218
// Packages and bundle ids that are ForkLift: the app and its test build.
const OWN = /^io\.github\.effcamp\.forklift(\.|$)/

/** Whether a record in the hub is one ForkLift wrote itself (by its client id or by its origin). */
export function isOwnRecord(rec: HubRecord | null | undefined): boolean {
  if (!rec || typeof rec !== 'object') return false
  if (/^opengym-/.test(String(rec.clientId || ''))) return true
  return OWN.test(String(rec.origin || ''))
}

type HrResult = ReturnType<typeof hrFromSamples>

// Each set's heart rate and the rest's after it, where the set has none of its own yet.
function setsHeartRate(w: Workout, sets: HrResult['sets']): boolean {
  let changed = false
  for (const [key, got] of sets) {
    const [ei = NaN, si = NaN] = key.split(':').map(Number)
    const set = w.entries?.[ei]?.sets?.[si]
    if (!set) continue
    if (got.hr && !sanitizeHr(set.hr)) {
      set.hr = got.hr
      changed = true
    }
    if (got.restHr && !sanitizeHr(set.restHr)) {
      set.restHr = got.restHr
      changed = true
    }
  }
  return changed
}

// The session's heart rate, unless a watch gave it or an earlier read of ours had as many samples.
function sessionHeartRate(w: Workout, res: HrResult, src: string): boolean {
  const cur = (w.hr && typeof w.hr === 'object' ? w.hr : null) as { src?: unknown; n?: unknown } | null
  const fuller = !cur || (cur.src === src && res.n > (Number(cur.n) || 0))
  if (!fuller || cur?.src === 'watch') return false
  w.hr = { ...res.session, src, n: res.n }
  return true
}

/**
 * The heart rate read for workout `wid` (`samples`: [ms, bpm] from the hub) put into the log `S`
 * (mutated). Only sets without a reading get one; the session's reading is set when the workout
 * has none, or replaced by a fuller one from the same hub (Garmin and Fitbit sync late, so a
 * read right after the workout can hold only part of it). One the watch took is never replaced.
 * Returns whether anything changed.
 */
export function mergeHeartRate(
  S: Partial<State> | null | undefined,
  wid: unknown,
  samples: unknown,
  src: string
): boolean {
  const w = (S?.workouts || []).find(x => x && x.id === wid)
  if (!w) return false
  const res = hrFromSamples(w, samples)
  let changed = setsHeartRate(w, res.sets)
  if (res.session && sessionHeartRate(w, res, src)) changed = true
  return changed
}

/** Whether a workout still has sets the hub could fill: one done and without a heart rate. */
export function lacksHeartRate(w: Partial<Workout> | null | undefined): boolean {
  if (!w || typeof w !== 'object') return false
  if (!w.hr) return true
  return (w.entries || []).some(e => (e?.sets || []).some(s => s && (s.done === true || s.sides) && !sanitizeHr(s.hr)))
}

/** The id a hub sample gets among a day's weigh-ins: the same on every phone that reads it. */
export function hubReadingId(r: HubRecord | null | undefined): string {
  return 'h' + hashId(String(r?.id || r?.t || ''))
}

// Other apps' weigh-ins with a time and a plausible weight, oldest first.
function weighInsOf(records: unknown): { t: number; kg: number; id: string | null }[] {
  const fresh: { t: number; kg: number; id: string | null }[] = []
  for (const r of (Array.isArray(records) ? records : []) as (HubRecord | null)[]) {
    if (!r || isOwnRecord(r)) continue
    const t = Number(r.t),
      kg = Number(r.kg)
    if (!(t > 0) || !(kg >= KG_MIN && kg <= KG_MAX)) continue
    fresh.push({ t, kg, id: r.id || null })
  }
  return fresh
}

/** What the log would call a sample: by the day it is on, where this phone is or was. Two phones that read it a few zones apart
    may have it on the day before or after. */
const hubIds = (d: string, rid: string): string[] => [d, addDays(d, -1), addDays(d, 1)].map(day => `${day}.${rid}`)

/**
 * Weigh-ins from the hub (`records`: [{ t, kg, id, origin, clientId }]) put into the log `S`
 * (mutated), each with its time (#859): a scale that weighs you morning and evening gives the day
 * two readings, and the profile's daily value (core/weigh-ins.ts) picks the one the charts use.
 * `seen` is this phone's memo of what it imported ({ [reading id]: { id, t } }), updated in place,
 * which makes a second read of the same records a no-op. A sample is left out when the day already
 * has it (by the hub's id) or another weigh-in at the same minute (typed in, or read by another
 * phone), when it is one that was typed or came from a scale of ours within minutes, or when it was removed in ForkLift (`deleted`), it or another app's copy of the same weigh-in. Weights go in in
 * the profile's unit. Returns the days changed.
 */
export function mergeWeighIns(
  S: Profile,
  records: unknown,
  {
    src,
    seen = {},
    deleted = deletedIn(S)
  }: {
    src?: string | null
    seen?: Record<string, { id?: string | null; t: number } | undefined>
    deleted?: Deleted
  } = {}
): string[] {
  const unit = S?.unit === 'lb' ? 'lb' : 'kg'
  const fresh = weighInsOf(records)
  if (!fresh.length) return []
  fresh.sort((a, b) => a.t - b.t)
  const here = new Set(allReadings(S.bodyweight as WeighInDay[]).map(r => r.id))
  const isHere = weighInsHere(S)
  const days = new Set<string>()
  for (const r of fresh) {
    const rid = hubReadingId(r)
    if (seen[rid]) continue
    const d = isoOf(new Date(r.t)),
      at = timeOf(r.t)
    const day = (S.bodyweight as (WeighInDay | null)[] | undefined)?.find(b => b?.d === d)
    if ((deleted.bodyweight[d] ?? 0) > r.t) continue // the day was removed in ForkLift after it was taken
    const isKnown = hubIds(d, rid).some(id => here.has(id) || (deleted.weighIns[id] ?? 0) > 0)
    if (isKnown || readingsOf(day).some(x => x.at && x.at === at) || isHere(r) || wasRemoved(S, r)) {
      seen[rid] = { id: r.id, t: r.t }
      continue
    }
    const w = Math.round((unit === 'lb' ? r.kg * LB_PER_KG : r.kg) * 10) / 10
    addWeighIn(S, { d, at, w, t: r.t, id: `${d}.${rid}`, src, sid: r.id })
    seen[rid] = { id: r.id, t: r.t }
    days.add(d)
  }
  return [...days].sort()
}

/* ---------- body composition (body fat, lean mass, bone mass, body water, BMR) ---------- */
//
// What a smart scale saves to the hub besides the weight (idea by @baron-de-ropp (#197) and
// @TheBlackSide243 (#589), body water from @elmillgoa (#1014)). Health Connect has all five, Apple
// Health body fat and lean mass. It is shown under Body measurements as the hub has it, read-only,
// and never competes with a measurement you typed in. Until 2026-12-14 it was kept in this phone's
// health file only; now it syncs (S.bodyComp below).

/** All of them, the ones only a scale of ours gives too (core/body-values.ts). */
export const BODY_KINDS: string[] = KINDS

/* Synced since 2026-12-14 (the maintainer: body fat should reach the server too): what is read
   now goes into the profile as `S.bodyComp`, a map (a
   `map_entry` record per reading), so it syncs and every device shows it. Each entry is
   { k: kind, t, v, d, src, _ts } (`d`, its day, is filled in by lib/body-fat.ts dateBodyComp), keyed by the reading's hub id, so two phones reading the same
   reading write the same key. Still read-only and never mixed into the measurements you type in.
   The phone file's old `body` moves into it once (lib/health-sync.ts). */

/** A reading's key in S.bodyComp: the same on every phone that reads it. */
export const bodyCompKey = (r: HubRecord | null | undefined): string =>
  'b' + hashId(String(r?.kind) + ':' + String(r?.id || r?.t || ''))

/**
 * Body-composition records from the hub (fat in percent, masses in kg, BMR in kcal a day) added to `S.bodyComp`
 * (mutated), stamped `now`. Skips ForkLift's own, unknown kinds, values out of range, a key already
 * there, a reading of the same kind at the same time (a second scale app copying the first), and one of a
 * weigh-in that has its own from the scale, or that was deleted, by itself or with its whole day (`deleted`).
 * Returns the keys added.
 */
export function addBodyComp(
  S: { bodyComp?: unknown } & Pick<Profile, 'bodyweight' | 'weighInsGone'>,
  records: unknown,
  {
    src,
    now = Date.now(),
    deleted = deletedIn(S as Profile)
  }: { src?: string | null; now?: number; deleted?: Deleted } = {}
): string[] {
  const map = (S.bodyComp && typeof S.bodyComp === 'object' && !Array.isArray(S.bodyComp) ? S.bodyComp : {}) as Record<
    string,
    BodyCompRecord | null | undefined
  >
  const at = new Set(Object.values(map).map(e => e && e.k + '@' + e.t))
  const added: string[] = []
  const isHere = valuesHere(S as WeighInState, d => deleted.bodyweight[d])
  for (const r of (Array.isArray(records) ? records : []) as (HubRecord | null)[]) {
    if (!r || isOwnRecord(r) || !isBodyKind(r.kind)) continue
    const t = Number(r.t),
      v = bodyValue(r.kind, r.v)
    if (!(t > 0) || v === null) continue
    const key = bodyCompKey(r)
    if (Object.hasOwn(map, key) || at.has(r.kind + '@' + t) || isHere(r.kind, t)) continue
    map[key] = { k: r.kind, t, v, ...(src ? { src } : {}), _ts: now }
    at.add(r.kind + '@' + t)
    added.push(key)
  }
  if (added.length) S.bodyComp = map
  return added
}

/** What the weigh-ins of a day say besides the weight. */
const bodyOn = ({ d, ins }: { d: string; ins?: unknown }) =>
  ((Array.isArray(ins) ? ins : []) as (StoredReading | null)[]).flatMap(r => {
    const t = Number(r?.seen?.t ?? r?.t)
    return t > 0 ? Object.entries(r?.body ?? {}).map(([kind, v]) => ({ kind, t, v, d })) : []
  })

/** S.bodyComp as bodyCompSummary takes it: { fat: [{ t, v }], ... }, oldest first per kind. With what the weigh-ins of these
    days have (`body`), which a scale measured in one step with the weight. */
export function bodyCompLists(
  map: unknown,
  days?: readonly { d: string; ins?: unknown }[] | null
): Record<string, { t: number; v: number; d?: string }[]> {
  const out: Record<string, { t: number; v: number; d?: string }[]> = {}
  for (const k of BODY_KINDS) out[k] = []
  for (const e of Object.values(
    (map && typeof map === 'object' ? map : {}) as Record<string, Partial<BodyCompRecord> | null>
  )) {
    const into = e ? out[String(e.k)] : undefined
    if (e && into && Number(e.t) > 0 && Number.isFinite(Number(e.v)))
      into.push({ t: Number(e.t), v: Number(e.v), ...(e.d ? { d: e.d } : {}) })
  }
  for (const { kind, ...point } of (days ?? []).flatMap(bodyOn)) out[kind]?.push(point)
  for (const k of BODY_KINDS) out[k]?.sort((a, b) => a.t - b.t)
  return out
}

/** The phone file's old body store ({ fat: [{ t, v, id }], ... }) as hub records, to move it. */
export function bodyCompRecords(store: Partial<BodyStore> | null | undefined): HubRecord[] {
  const out: HubRecord[] = []
  for (const k of BODY_KINDS) {
    const xs = store?.[k]
    for (const x of (Array.isArray(xs) ? xs : []) as (BodyPoint | null)[])
      out.push({ kind: k, t: x?.t, v: x?.v, id: x?.id })
  }
  return out
}

/**
 * What the Body measurements screen shows of it: per kind with any reading, the latest one and the
 * change since the reading closest to 30 days before it (null without one at least a week older).
 */
export interface BodySummary {
  kind: string
  t: number
  v: number
  change: number | null
}
export function bodyCompSummary(store: Partial<BodyStore> | null | undefined): BodySummary[] {
  const out: BodySummary[] = []
  for (const kind of BODY_KINDS) {
    const had = store?.[kind]
    const list = Array.isArray(had) ? had : []
    const latest = list.at(-1)
    if (!latest) continue
    const want = latest.t - 30 * DAY_MS
    const older = list.filter(x => x.t <= latest.t - 7 * DAY_MS)
    const base = older.reduce<BodyPoint | null>(
      (best, x) => (!best || Math.abs(x.t - want) < Math.abs(best.t - want) ? x : best),
      null
    )
    out.push({ kind, t: latest.t, v: latest.v, change: base ? Math.round((latest.v - base.v) * 10) / 10 : null })
  }
  return out
}
