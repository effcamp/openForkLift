// What another copy has, added to the one that stands with the server: a guest's after "Add them", one that was kept while
// a sign-in's question was open, or an old one of the account that does not say what of it was sent. Record by record and by
// the rule of every edit (lib/edit-list.ts): what only that copy has is an edit of now, or waits as edited by nobody where
// the server could not be asked, and what both have stays as the account has it. Nothing of it is lost: what does not go in
// is set aside.
import {
  halvesOf,
  keyOf,
  noteEdits,
  recordsIn,
  sameData,
  timesIn,
  timesOf,
  type Local,
  type Marks,
  type Times
} from '../../lib/edit-list.ts'
import { LIST_KINDS, patchProfile } from '../../lib/profile-records.ts'
import { type Ctx } from './context.ts'
import { DEF, asState } from './defaults.ts'
import { inUnitWith } from './in-unit.ts'
import { editTime, listsOf } from './records.ts'
import { persist } from './saving.ts'
import { OTHER_VERSION, keepLost } from './set-aside.ts'
import { type LocalExtras } from './types.ts'
import { readDayNote } from '@forklift/core/day-notes'
import { type State } from '@forklift/core/model'
import { inUnitOf } from '@forklift/core/units'
import { dailyModeOf, dailyValue, mergeDay, readingsOf, stampOf, type WeighInDay } from '@forklift/core/weigh-ins'

type Doc = Record<string, unknown>
type Lost = { key: string; data: unknown }[]
const isMap = (v: unknown): v is Doc => !!v && typeof v === 'object' && !Array.isArray(v)
const keyFor = (l: Local) => keyOf(l.kind, l.id)
export const NOTHING: Marks = { confirmed: {}, pending: {} }

/** Emptied, which says nothing to an account that never had it. */
function isEmpty({ kind, data }: Local): boolean {
  if (kind === 'day_note') return !readDayNote(data)
  if (data == null || data === '') return true
  return typeof data === 'object' && !Object.entries(data).some(([k, v]) => k !== '_ts' && v != null)
}

/** The app keeps these by itself, from the workouts: another version of one is no loss. */
const isKeptByApp = (l: Local) => /^(exWeights|sessionTargets):/.test(l.id)
const PLAN = new Set(['week', 'dayPlan'])
const NOTES = /^(exNotes|exAliases|exShownName|gymNotes|activities|bodyComp|dayPhotos|recoverySessions|journalFolders):/
/** Which day has what: this goes together. */
const SCHEDULE = new Set(['week', 'dayPlan', 'queue', 'rotation', 'scheduleMode', 'programme'])
/** The settings of a backup that is merged in: what a person made, where there is none here. How this app is set stays. */
const isAdded = (S: State, id: string) =>
  id === 'favEx' || id === 'customMeasurements' || PLAN.has(id) || (SCHEDULE.has(id) && !hasSchedule(S))
const hasSchedule = (S: State) => [...SCHEDULE].some(id => !isEmpty({ kind: 'setting', id, data: S[id], ord: null }))
/** What a person wrote down or planned; a setting, or what the app works out, is none of it. */
const isMade = ({ kind, id }: Local) =>
  kind === 'setting' ? PLAN.has(id) || id === 'favEx' : kind !== 'map_entry' || NOTES.test(id)

interface Found {
  /** The account's copy, with what goes into a record that it has as well: the readings of a day, the plan of a day it has
      nothing planned for, favourites. */
  joined: State
  /** What only the other copy has; `back`: and was deleted in the account. */
  news: Local[]
  back: Local[]
  /** What both have, as the other copy has it. */
  differ: Local[]
  /** Of a day with a weigh-in or a measurement in both, the one that cannot stay; the plan, where a day of it is another. */
  lost: Lost
  /** Weigh-in days and days of the plan that `joined` has more in. */
  weighIns: number
  planned: number
  /** Favourites that it has more. */
  favourites: number
}

/** `from`, in the unit of `S`, against that. `since`: it is what was edited after all that, and `backup`: a backup (addTo). */
function compare(from: State, S: State, marks: Marks, { since = false, backup = false } = {}): Found {
  const here = recordsIn(S, NOTHING)
  const none = { weighIns: 0, planned: 0, favourites: 0 }
  const out: Found = { joined: { ...S }, news: [], back: [], differ: [], lost: [], ...none }
  for (const [key, l] of recordsIn(from, NOTHING)) {
    const mine = here.get(key)
    const was = timesOf(marks, key)
    if (isEmpty(l) || (mine && sameData(mine.data, l.data))) continue
    if (l.kind === 'setting' && ((!since && isDefault(l)) || (backup && !isAdded(S, l.id)))) continue
    const isHere = l.kind === 'setting' ? isChosen(mine, was, backup) : isThere(mine, was)
    if (joinDay(out, l, backup) || (isHere && joinSetting(out, l, since))) continue
    if (isHere) out.differ.push(l)
    else out[was ? 'back' : 'news'].push(l)
  }
  return out
}

const isDefault = (l: Local) => sameData(l.data, (DEF as Doc)[l.id])
const isThere = (mine: Local | undefined, was: Times | undefined) => !!mine || (!!was && !was.deleted)
/** A setting at its default was never chosen. For a backup it is missing where there is nothing in it. */
const isChosen = (mine: Local | undefined, was: Times | undefined, backup: boolean) =>
  backup ? !!mine && !isEmpty(mine) : !!was || (!!mine && !isDefault(mine))

/** The readings of both of a day, where one they share stays as it is in `mine`; null where there are no more. */
function moreOf(mine: WeighInDay, day: WeighInDay, mode: string): WeighInDay | null {
  if (!Array.isArray(mine.ins) && !Array.isArray(day.ins)) return null
  const has = new Set(readingsOf(mine).map(r => r.id))
  const ins = readingsOf(day).filter(r => !has.has(r.id))
  if (!ins.length) return null
  return mergeDay(mine, { ...day, ins, gone: undefined, w: dailyValue(ins, mode), t: stampOf({ ins }) }, mode)
}
/** Whether a reading that both have is another one there. */
const readsOther = (mine: WeighInDay, day: WeighInDay) =>
  readingsOf(mine).some(a => readingsOf(day).some(b => a.id === b.id && (a.w !== b.w || a.at !== b.at)))

/** A weigh-in or a measurement on a day that the account has one of too: the readings of both. True where it has. `stays`: what is
    in both stays as it is here, whichever is later. */
function joinDay(out: Found, l: Local, stays: boolean): boolean {
  if (l.kind !== 'weigh_in' && l.kind !== 'measurement') return false
  const field = LIST_KINDS[l.kind]
  const list = (out.joined[field] ?? []) as (Doc | null)[]
  const day = l.data as WeighInDay
  const at = list.findIndex(x => x?.d === day.d)
  if (at < 0) return false
  const mine = list[at] as unknown as WeighInDay
  const mode = dailyModeOf(out.joined)
  const both = l.kind !== 'weigh_in' ? mine : ((stays ? moreOf(mine, day, mode) : mergeDay(mine, day, mode)) ?? mine)
  // Said again later, it is no other weigh-in.
  const said = ({ t: _, ...rest }: WeighInDay) => rest
  const change = !sameData(said(both), said(mine))
  if (change) {
    Object.assign(out.joined, { [field]: list.map((x, i) => (i === at ? both : x)) })
    out.weighIns++
  }
  // From before a day had readings, it is the one or the other.
  const whole = both === mine || both === day || (stays && readsOther(mine, day))
  if (whole && !sameData(said(mine), said(day))) out.lost.push({ key: keyFor(l), data: both === day ? mine : day })
  return true
}

/** The account's plan stands, and a day it has nothing planned for takes the other's; a day planned `since` counts always.
    Favourites are of both. */
function joinSetting(out: Found, l: Local, since: boolean): boolean {
  const { id, data } = l
  if (l.kind !== 'setting') return false
  const mine = out.joined[id]
  if (id === 'favEx' && Array.isArray(data) && Array.isArray(mine)) {
    const more = (data as unknown[]).filter(x => !mine.includes(x))
    if (more.length) Object.assign(out.joined, { [id]: [...(mine as unknown[]), ...more] })
    out.favourites += more.length
    return true
  }
  if (!PLAN.has(id) || !isMap(data) || !(isMap(mine) || mine == null)) return false
  const planned = new Map(planOf(mine))
  const other = planOf(data).filter(([day, v]) => !sameData(v, planned.get(day)))
  const more = other.filter(([day]) => since || !planned.has(day))
  if (more.length) Object.assign(out.joined, { [id]: { ...mine, ...Object.fromEntries(more) } })
  if (more.length < other.length) out.lost.push({ key: keyFor(l), data })
  out.planned += more.length
  return true
}
export const planOf = (data: unknown) =>
  Object.entries(isMap(data) ? data : {}).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))

/** These records written into a copy; one that is new in a list by days goes where its day is. */
export function withRecords(S: State, records: Local[]): State {
  if (!records.length) return S
  const here = recordsIn(S, NOTHING)
  const isNew = (l: Local) => l.kind in LIST_KINDS && !here.has(keyFor(l))
  const next = patchProfile(
    S,
    records.filter(l => !isNew(l)).map(({ kind, id, data }) => ({ kind, id, data }))
  )
  for (const l of records.filter(isNew)) {
    const field = LIST_KINDS[l.kind as keyof typeof LIST_KINDS]
    const list = (Array.isArray(next[field]) ? next[field] : []) as unknown[]
    const when = whenOf(l.data)
    const at = when ? list.findIndex(x => whenOf(x) > when) : -1
    next[field] = at < 0 ? [...list, l.data] : [...list.slice(0, at), l.data, ...list.slice(at)]
  }
  return asState(next)
}
const whenOf = (x: unknown) =>
  isMap(x) && typeof x.d === 'string' ? x.d + String(Number(x.start ?? x.t) || 0).padStart(16, '0') : ''

interface From {
  /** The copy is the account's own: of what both have, the later stands, where it says when that was, and a switch of the unit
      that kept the numbers counts for it as well. Any other's numbers are converted, always. */
  own?: boolean
  /** It is what was edited here after the sign-in (since.ts): the account's own edits, of now. */
  since?: boolean
  /** What only it has is an edit of now, and not by nobody: this device has just heard all that the server has. */
  now?: boolean
  /** Why what does not go in is set aside. */
  why?: string
  /** It is a backup, made in this unit: what is here already stays, and so do the settings. */
  backup?: 'kg' | 'lb'
}

/** When this record of a copy was last edited, as the versions of the app before the lists noted it; 0 when they did not. */
function editedAt(S: State, { kind, id, data }: Local): number {
  const own = isMap(data) ? data._ts || (kind === 'weigh_in' || kind === 'measurement' ? data.t : 0) : 0
  const field = kind === 'programme' ? 'programmes:' + id : id
  return Number(own || (isMap(S.edited) ? S.edited[field.replace(':', '.')] : 0)) || 0
}

/** The workout that goes on, where two copies become one: the first's. Another one of the second is lost there. */
export function oneRunning(first: State, second: State, lost: Lost) {
  if (first.active && second.active && first.active.id !== second.active.id)
    lost.push({ key: 'active', data: second.active })
  return first.active ?? second.active ?? null
}

/** What converting a weight and rounding it can make of it, there and back (core/units.ts). */
const ROUNDED = { kg: 0.5, lb: 1 }
/** The same but for that. `there`: `b` in the other unit, where every number that is another one is a weight. */
function isNearly(a: unknown, b: unknown, there: unknown, by: number): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b || (b !== there && Math.abs(a - b) <= by)
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return sameData(a, b)
  const [x, y, z] = [a, b, there] as Doc[]
  // The volume of a workout is worked out from its sets.
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => k !== 'vol')
  return keys.every(k => isNearly(x?.[k], y?.[k], z?.[k], by))
}

/** Whether a record of a backup made in `unit` is the one `here` but for the rounding. */
function roundedIn(S: State, here: Map<string, Local>, unit: From['backup']): (l: Local) => boolean {
  const mine = S.unit ?? 'kg'
  if (!unit || unit === mine) return () => false
  const there = recordsIn(inUnitOf(S, { unit }), NOTHING)
  return l => isNearly(l.data, here.get(keyFor(l))?.data, there.get(keyFor(l))?.data, ROUNDED[mine])
}

/** A day of weigh-ins with the value that this choice of it shows. */
function inMode(day: WeighInDay, mode: string): WeighInDay {
  const w = Array.isArray(day.ins) && stampOf(day) === day.t ? dailyValue(readingsOf(day), mode) : null
  return w === null || w === day.w ? day : { ...day, w }
}
/** The choice of it that counts once these are in. */
function modeWith(S: State, records: Local[]) {
  const chosen = records.find(l => l.id === 'bwDaily')
  return dailyModeOf(chosen ? { bwDaily: chosen.data } : S)
}
/** Every day of a copy so: `S` itself where that changes nothing. */
export function daysInMode(S: State): State {
  const days = (Array.isArray(S.bodyweight) ? S.bodyweight : []) as unknown as (WeighInDay | null)[]
  const next = days.map(day => day && inMode(day, dailyModeOf(S)))
  return next.some((day, i) => day !== days[i]) ? asState({ ...S, bodyweight: next }) : S
}

/** `from` added to the copy here, by the lists it has with the server. Without an await, so that it is saved in one go with what
    comes before it. */
export function addTo(
  ctx: Ctx,
  from: State,
  { own = false, since = false, now: isNow = false, why = OTHER_VERSION, backup }: From = {}
): void {
  const { S } = ctx.get()
  const r: Marks & { reset?: number } = listsOf(ctx) ?? { ...NOTHING } // a guest's has none
  const now = editTime(ctx, r)
  const onServer = (at: number) => (at ? Math.min(at + ctx.clockSkew, now) : 0)
  // Its exercises' own units only say how to convert it.
  const copy = own ? { ...inUnitWith(from, S), exUnit: S.exUnit } : inUnitOf(from, { unit: S.unit })
  const { joined, news, back, differ, ...found } = compare(copy, S, r, { since, backup: !!backup })
  const at = own ? onServer(Number(from._ts) || 0) : isOfNow(r, isNow) ? now : 0
  const here = recordsIn(S, NOTHING)
  const timeOf = (l: Local) => onServer(editedAt(from, l))
  /** When the account's version was edited. */
  const theirs = (l: Local) => {
    const mine = here.get(keyFor(l))
    return Math.max(timesOf(r, keyFor(l))?.at ?? 0, mine ? onServer(editedAt(S, mine)) : 0)
  }
  const isLater = (l: Local) => timeOf(l) > theirs(l)
  // This copy does not say when it was edited: the time of all of it decides, and the account's version is kept aside then.
  const isUntold = (l: Local) => {
    const mine = here.get(keyFor(l))
    return !timeOf(l) && !(mine && editedAt(S, mine)) && at > theirs(l)
  }
  const again = own ? back.filter(isLater) : back
  const over = own ? differ.filter(l => isLater(l) || isUntold(l)) : []
  // Its days may show the value of another choice of it, or the choice comes with it.
  const mode = modeWith(S, [...news, ...over, ...(since ? differ : [])])
  for (const l of [...news, ...back]) if (l.kind === 'weigh_in') l.data = inMode(l.data as WeighInDay, mode)
  // Edits of now: of what the account has as well, or had deleted.
  const has = daysInMode(asState({ ...joined, bwDaily: mode }))
  const edited = withRecords(asState({ ...has, bwDaily: S.bwDaily }), since ? [...again, ...news, ...differ] : again)
  noteEdits(S, edited, r, now)
  // And what has the time of that copy, or none.
  const next = since ? edited : withRecords(edited, [...news, ...over])
  noteFrom(r, recordsIn(next, r), { news: since ? [] : news, over, at, timeOf, backup, now })
  const isRounded = roundedIn(S, here, backup)
  const out = [...back, ...differ].filter(
    l =>
      !since &&
      !again.includes(l) &&
      !over.includes(l) &&
      !isKeptByApp(l) &&
      (own || l.kind !== 'setting') &&
      !isRounded(l)
  )
  const replaced = over.filter(l => !timeOf(l) && !isKeptByApp(l)).map(l => here.get(keyFor(l)))
  const aside = [...out, ...replaced].filter(l => !!l)
  const lost = [...found.lost, ...aside.map(l => ({ key: keyFor(l), data: l.data }))]
  next.active = oneRunning(S, copy, lost)
  persist(ctx, next, false, true, false)
  if (lost.length) keepLost(ctx, lost, why)
}

/** Whether what only the other copy has is an edit of now. Also after a reset that is not through: what is older goes with it. */
const isOfNow = (r: { reset?: number }, heard: boolean) => heard || r.reset !== undefined

/** Notes what was taken from another copy: `news` with the time of all of it, what goes over a record here with its own. */
function noteFrom(
  r: Marks,
  placed: Map<string, Local>,
  {
    news,
    over,
    at,
    timeOf,
    backup,
    now
  }: { news: Local[]; over: Local[]; at: number; timeOf: (l: Local) => number; backup: From['backup']; now: number }
) {
  r.pending = { ...r.pending }
  for (const l of news) {
    const ord = placed.get(keyFor(l))?.ord ?? null
    r.pending[keyFor(l)] = {
      at,
      ...(ord === null ? {} : { ord, movedAt: at }),
      ...(backup && !at ? { brought: now } : {})
    }
  }
  for (const l of over)
    r.pending[keyFor(l)] = { ...timesIn(halvesOf(r, keyFor(l))), at: timeOf(l) || at, deleted: undefined }
}

const SETUP = new Set(['gym_card', 'equipment_profile', 'measurement', 'day_note', 'day_form', 'programme'])

/** What "Add them" would add of `from` to the profile (`S`, and what is known of its records): what the question is about. */
export function onlyIn(from: State, S: State, marks: Marks): LocalExtras {
  const { news, back, weighIns, planned } = compare(inUnitOf(from, { unit: S.unit }), S, marks)
  const more = [...news, ...back]
  const count = (is: (l: Local) => boolean) => more.filter(is).length
  const plan = more.filter(l => PLAN.has(l.id)).flatMap(l => planOf(l.data))
  return {
    workouts: count(l => l.kind === 'workout'),
    bodyweight: count(l => l.kind === 'weigh_in') + weighIns,
    customEx: count(l => l.kind === 'exercise'),
    routines: count(l => l.kind === 'routine'),
    setup: count(l => SETUP.has(l.kind) || (l.kind === 'map_entry' && NOTES.test(l.id))) + planned + plan.length
  }
}

/** Whether `from` holds anything a person made that the profile has not just so: gone, if it went without a word. */
export function holdsOther(from: State, S: State, marks: Marks): boolean {
  const c = compare(inUnitOf(from, { unit: S.unit }), S, marks)
  return [...c.news, ...c.back, ...c.differ].some(isMade) || c.lost.length + c.weighIns + c.planned + c.favourites > 0
}

/** Whether a copy holds anything a person made: workouts, a plan, notes. Settings alone are none of it. */
export const isWorthKeeping = (S: State): boolean => holdsOther(S, asState({ unit: S.unit }), NOTHING)
