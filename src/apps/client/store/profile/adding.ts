// What another copy has, added to the one that stands with the server: a guest's after "Add them", one that was kept while
// a sign-in's question was open, or an old one of the account that does not say what of it was sent. Record by record and by
// the rule of every edit (lib/edit-list.ts): what only that copy has waits as edited by nobody, and what both have stays as
// the account has it. Nothing of it is lost: what does not go in is set aside.
import {
  halvesOf,
  keyOf,
  noteEdits,
  onTop,
  recordsIn,
  sameData,
  timesIn,
  timesOf,
  type Local,
  type Marks
} from '../../lib/edit-list.ts'
import { LIST_KINDS, patchProfile } from '../../lib/profile-records.ts'
import { type Ctx } from './context.ts'
import { DEF, asState } from './defaults.ts'
import { inUnitWith } from './in-unit.ts'
import { loadRecs, serverNow } from './records.ts'
import { persist } from './saving.ts'
import { LATER, OTHER_VERSION, keepLost } from './set-aside.ts'
import { type LocalExtras } from './types.ts'
import { readDayNote } from '@forklift/core/day-notes'
import { type State } from '@forklift/core/model'
import { inUnitOf } from '@forklift/core/units'
import { dailyModeOf, mergeDay, type WeighInDay } from '@forklift/core/weigh-ins'

type Doc = Record<string, unknown>
type Lost = { key: string; data: unknown }[]
const isMap = (v: unknown): v is Doc => !!v && typeof v === 'object' && !Array.isArray(v)
const keyFor = (l: Local) => keyOf(l.kind, l.id)
const NOTHING: Marks = { confirmed: {}, pending: {} }

/** Emptied, which says nothing to an account that never had it. */
function isEmpty({ kind, data }: Local): boolean {
  if (kind === 'day_note') return !readDayNote(data)
  if (data == null || data === '') return true
  return typeof data === 'object' && !Object.entries(data).some(([k, v]) => k !== '_ts' && v != null)
}

/** The app keeps these by itself, from the workouts: another version of one is no loss. */
const isKeptByApp = (l: Local) => /^(exWeights|sessionTargets):/.test(l.id)

interface Found {
  /** The account's copy, with what goes into a record that it has as well: the readings of a day, the plan of a day it has
      nothing planned for, favourites. */
  joined: State
  /** What only the other copy has; `back`: and was deleted in the account. */
  news: Local[]
  back: Local[]
  /** What both have, as the other copy has it. */
  differ: Local[]
  /** Of a day with a weigh-in or a measurement in both, the one that cannot stay. */
  lost: Lost
  /** Weigh-in days and days of the plan that `joined` has more in. */
  weighIns: number
  planned: number
}

/** `from`, in the unit of `S`, against that. */
function compare(from: State, S: State, marks: Marks, only: (key: string) => boolean): Found {
  const here = recordsIn(S, NOTHING)
  const out: Found = { joined: { ...S }, news: [], back: [], differ: [], lost: [], weighIns: 0, planned: 0 }
  for (const [key, l] of recordsIn(from, NOTHING)) {
    if (!only(key) || isEmpty(l) || (l.kind === 'setting' && sameData(l.data, (DEF as Doc)[l.id]))) continue
    const mine = here.get(key)
    const was = timesOf(marks, key)
    if (mine && sameData(mine.data, l.data)) continue
    if (joinDay(out, l) || (l.kind === 'setting' && was && joinSetting(out, l))) continue
    if (l.kind === 'setting' ? was : mine || (was && !was.deleted)) out.differ.push(l)
    else out[was ? 'back' : 'news'].push(l)
  }
  return out
}

/** A weigh-in or a measurement on a day that the account has one of too: the readings of both. True where it has. */
function joinDay(out: Found, l: Local): boolean {
  if (l.kind !== 'weigh_in' && l.kind !== 'measurement') return false
  const field = LIST_KINDS[l.kind]
  const list = (out.joined[field] ?? []) as (Doc | null)[]
  const day = l.data as WeighInDay
  const at = list.findIndex(x => x?.d === day.d)
  if (at < 0) return false
  const mine = list[at] as unknown as WeighInDay
  const both = l.kind === 'weigh_in' ? (mergeDay(mine, day, dailyModeOf(out.joined)) ?? mine) : mine
  // Said again later, it is no other weigh-in.
  const said = ({ t: _, ...rest }: WeighInDay) => rest
  const change = !sameData(said(both), said(mine))
  if (change) {
    Object.assign(out.joined, { [field]: list.map((x, i) => (i === at ? both : x)) })
    out.weighIns++
  }
  // From before a day had readings, it is the one or the other.
  const whole = both === mine || both === day
  if (whole && !sameData(said(mine), said(day))) out.lost.push({ key: keyFor(l), data: change ? mine : day })
  return true
}

/** The account's plan stands, and a day it has nothing planned for takes the other's. Favourites are of both. */
function joinSetting(out: Found, { id, data }: Local): boolean {
  const mine = out.joined[id]
  if (id === 'favEx' && Array.isArray(data) && Array.isArray(mine)) {
    const more = (data as unknown[]).filter(x => !mine.includes(x))
    if (more.length) Object.assign(out.joined, { [id]: [...(mine as unknown[]), ...more] })
    return true
  }
  if ((id !== 'week' && id !== 'dayPlan') || !isMap(data) || !(isMap(mine) || mine == null)) return false
  const more = planOf(data).filter(([day]) => !(day in (mine ?? {})))
  if (more.length) Object.assign(out.joined, { [id]: { ...Object.fromEntries(more), ...mine } })
  out.planned += more.length
  return true
}
const planOf = (data: unknown) =>
  Object.entries(isMap(data) ? data : {}).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))

/** These records written into a copy; one that is new in a list by days goes where its day is. */
function withRecords(S: State, records: Local[]): State {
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
  /** The copy is the account's own, last changed at its `_ts`: of what both have, the later stands, and a switch of the unit
      that kept the numbers counts for it as well. Any other's numbers are converted, always. */
  own?: boolean
  /** Which records of it are meant. */
  only?: (key: string) => boolean
}
const all = () => true

/** The workout that goes on, where two copies become one: the first's. Another one of the second is lost there. */
export function oneRunning(first: State, second: State, lost: Lost) {
  if (first.active && second.active && first.active.id !== second.active.id)
    lost.push({ key: 'active', data: second.active })
  return first.active ?? second.active ?? null
}

/** `from` added to the copy here, which stands with the server. Without an await, so that it is saved in one go with what
    comes before it. */
export function addTo(ctx: Ctx, from: State, { own = false, only = all }: From = {}): void {
  const { S } = ctx.get()
  const r = loadRecs(ctx)
  const now = serverNow(ctx)
  const at = own ? Math.min((Number(from._ts) || 0) + ctx.clockSkew, now) : 0
  const copy = own ? inUnitWith(from, S) : inUnitOf(from, { unit: S.unit })
  const { joined, news, back, differ, ...found } = compare(copy, S, r, only)
  const isLater = (l: Local) => at > (timesOf(r, keyFor(l))?.at ?? 0)
  const again = own ? back.filter(isLater) : back
  const over = own ? differ.filter(isLater) : []
  // Edits of now: of what the account has as well, or had deleted.
  const edited = withRecords(joined, again)
  noteEdits(S, edited, r, now)
  // And what has the time of that copy, or none.
  const next = withRecords(edited, [...news, ...over])
  const placed = recordsIn(next, r)
  r.pending = { ...r.pending }
  for (const l of news) {
    const ord = placed.get(keyFor(l))?.ord ?? null
    r.pending[keyFor(l)] = { at, ...(ord === null ? {} : { ord, movedAt: at }) }
  }
  for (const l of over) r.pending[keyFor(l)] = { ...timesIn(halvesOf(r, keyFor(l))), at: onTop(at, 0) }
  const out = [...back, ...differ].filter(
    l => !again.includes(l) && !over.includes(l) && !isKeptByApp(l) && (own || l.kind !== 'setting')
  )
  const lost = [...found.lost, ...out.map(l => ({ key: keyFor(l), data: l.data }))]
  next.active = oneRunning(S, copy, lost)
  persist(ctx, next, false, true, false)
  if (lost.length) keepLost(ctx, lost, own ? LATER : OTHER_VERSION)
}

const SETUP = new Set(['gym_card', 'equipment_profile', 'measurement', 'day_note', 'day_form', 'programme'])
const NOTES = /^(exNotes|exAliases|exShownName):/

/** What "Add them" would add of `from` to the profile (`S`, and what is known of its records): what the question is about. */
export function onlyIn(from: State, S: State, marks: Marks, only: (key: string) => boolean = all): LocalExtras {
  const { news, back, weighIns, planned } = compare(inUnitOf(from, { unit: S.unit }), S, marks, only)
  const more = [...news, ...back]
  const count = (is: (l: Local) => boolean) => more.filter(is).length
  const plan = more.filter(l => l.id === 'week' || l.id === 'dayPlan').flatMap(l => planOf(l.data))
  return {
    workouts: count(l => l.kind === 'workout'),
    bodyweight: count(l => l.kind === 'weigh_in') + weighIns,
    customEx: count(l => l.kind === 'exercise'),
    routines: count(l => l.kind === 'routine'),
    setup: count(l => SETUP.has(l.kind) || (l.kind === 'map_entry' && NOTES.test(l.id))) + planned + plan.length
  }
}

/** Whether a copy holds anything a person made: workouts, a plan, notes. Settings alone are none of it. */
export const isWorthKeeping = (S: State): boolean =>
  Object.values(onlyIn(S, asState({ unit: S.unit }), NOTHING)).some(n => n > 0)
