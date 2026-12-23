/* What this device edited and the server has not confirmed yet, and what the server did confirm (root docs/design/SYNC.md,
   "On the device"). Both are lists of times by the name of a record (`kind:id`), never of data: the copy of the profile
   has that.

   - noteEdits: a change to the copy, from what it was to what it is. This is the only way into `pending` for an edit.
     What is not in there is not sent, whatever the copy holds, and a record that is missing is no deletion.
   - toSend: what waits, whole, as the copy has it now.
   - confirm, takeRecords: the server's answer. Who wins is one rule, the later time, and what is in a record and its
     place in its list each have their own.

   The order in which an answer is taken is in store/profile/exchange.ts. */
import {
  hasPlace,
  isRecordField,
  itemsOf,
  listIds,
  namesIn,
  patchProfile,
  placeList,
  placeOf,
  placedLists,
  splitProfile
} from './profile-records.ts'
import { declared, isMany } from '@forklift/core/synced'
import type { Kind, RecordPatch } from './profile-records.ts'

type Doc = Record<string, unknown>

/** When a record was last edited, and when it was given the place it has, on the server's clock. */
export interface Times {
  /** 0: never by anyone, so it is written where the server has none, and loses to any edit. */
  at: number
  movedAt?: number | null
  ord?: number | null
  deleted?: true
  /** When somebody brought it in, though it goes as edited by nobody (a backup, while the server could not be asked). When it
      loses to what was made without knowing of it, it is set aside like an edit: also once it was sent, since another device
      may have been without a connection as well. */
  brought?: number
}
export interface Confirmed extends Times {
  /** The server has it and this copy does not: this version of the app could not read it (lib/saved-data.ts). */
  unread?: true
  /** Its times are the latest they can be, not what the server said: from a version of the app that did not note them
      (store/profile/old-recs.ts). An edit never goes out with them, or it would win over a later one; once everything was
      read they are gone. */
  guess?: true
}
/** A day of weigh-ins that was deleted, or written anew, here while a day was one record (store/profile/fixed-ids.ts): the
    server's readings of it that were last edited when the day `was` go as well, at `at`, as they come in. */
export interface GoneDay {
  d: string
  /** Null where that version of the day was sent and never answered. It is that of the reading with the time `t` then. */
  was: number | null
  t?: number
  /** `was` is the latest it can be (Confirmed.guess). */
  guess?: true
  at: number
}
export interface Marks {
  confirmed: Record<string, Confirmed>
  pending: Record<string, Times>
  /** Until everything was read once. */
  days?: Record<string, GoneDay>
}

/** A record as `sync.exchange` answers it. */
export interface TimedRecord {
  kind: Kind
  id: string
  at: number
  deleted: boolean
  data: unknown
  ord: number | null
  movedAt: number | null
  /** Set on this device: there is no reading its data (lib/saved-data.ts checkRecords). */
  unread?: boolean
  /** Of a kept copy (store/profile/kept.ts): Confirmed.guess. */
  guess?: boolean
}
/** A record as it is sent. */
export interface Edit {
  kind: Kind
  id: string
  at: number
  data?: unknown
  deleted?: true
  ord?: number
  movedAt?: number | null
}

export const keyOf = (kind: string, id: string) => kind + ':' + id
const kindOf = (key: string) => key.slice(0, key.indexOf(':')) as Kind
const idOf = (key: string) => key.slice(key.indexOf(':') + 1)
const nameOf = (key: string) => ({ kind: kindOf(key), id: idOf(key) })
export const drop = (map: object, key: string) => Reflect.deleteProperty(map, key)

/** The unit, and how it was switched, are no edits: the server switches it for everyone (store/profile/unit.ts). */
export const isUnit = (key: string) => key === 'setting:unit' || key === 'setting:unitSet'

/** The time of an edit made on a version: later than that one's, also in the same millisecond or by a slow clock. The server
    takes two of one time for the same edit. */
export const onTop = (now: number, was: number | null | undefined) => Math.max(now, (was ?? 0) + 1)
const isLater = (a: number | null | undefined, b: number | null | undefined) => (a ?? 0) > (b ?? 0)

/** The same data whatever the order of its keys; a key holding undefined is no key. */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  let n = 0
  for (const k in a) {
    const v = (a as Doc)[k]
    if (v === undefined) continue
    n++
    if (!sameData(v, (b as Doc)[k])) return false
  }
  for (const k in b) if ((b as Doc)[k] !== undefined) n--
  return n === 0
}

/** The last there is to say of a record. */
export const timesOf = ({ confirmed, pending }: Marks, key: string): Times | undefined => pending[key] ?? confirmed[key]
/** The same for an edit of one half of it, its place or what is in it: the other half goes with its time, or with 0 where
    that is a guess. The server's then stands. */
export function halvesOf(marks: Marks, key: string): Times | undefined {
  const t = timesOf(marks, key)
  return t && !marks.pending[key] && marks.confirmed[key]?.guess ? unsure(t) : t
}
const unsure = (t: Times): Times => ({ ...timesIn(t), at: 0, ...(t.ord == null ? {} : { movedAt: 0 }) })
/** The times an edit of it has to be later than. */
function lastOf({ confirmed, pending }: Marks, key: string): { at: number; movedAt: number } {
  const [c, p] = [confirmed[key], pending[key]]
  return { at: Math.max(c?.at ?? 0, p?.at ?? 0), movedAt: Math.max(c?.movedAt ?? 0, p?.movedAt ?? 0) }
}
/** Whether what waits was edited here, what is in it and not only its place, on what was `confirmed` of it. */
export const wasEdited = (t: Times | undefined, was: Confirmed | undefined): boolean =>
  !!t?.at && (was?.guess ? t.at !== was.at : isLater(t.at, was?.at))
/** Whether what is here of `r` was made here, by an edit or by a backup that `r` did not know of (`brought`). */
const wasMade = ({ confirmed, pending }: Marks, key: string, r: TimedRecord): boolean =>
  !!pending[key]?.brought ||
  (!pending[key] && r.at < (confirmed[key]?.brought ?? 0)) ||
  wasEdited(pending[key], confirmed[key])
export const broughtIn = (t: Times | undefined) => (t?.brought ? { brought: t.brought } : {})
/** What is on the server just as a backup here had it: what is still to come of it is the same as if that had brought it. */
function keepBrought(marks: Marks, then: Marks, key: string): void {
  const [c, was] = [marks.confirmed[key], timesOf(then, key)]
  if (c && was?.brought) marks.confirmed[key] = { ...c, brought: was.brought }
}
const placeIn = (marks: Marks, key: string) => {
  const t = timesOf(marks, key)
  return t?.deleted ? undefined : t?.ord
}

// The maps the server holds entries of. A newer version of the app may have added one this version does not know: taken
// for a setting, its entries would be missing here.
function mapsIn({ confirmed }: Marks): Set<string> {
  const out = new Set<string>()
  const entry = 'map_entry:'
  for (const key of Object.keys(confirmed))
    if (key.startsWith(entry)) out.add(key.slice(entry.length, key.indexOf(':', entry.length)))
  return out
}

export interface Local {
  kind: Kind
  id: string
  data: unknown
  /** Its place in its list; null for a kind that is no list. */
  ord: number | null
}
const namesOf = (field: string) => {
  const d = declared(field)
  return namesIn(field, isMany(d) ? d : undefined)
}
/** The records of a copy, or of some of its fields, each list item with the place it has, or should have between the
    others. */
export function recordsIn(S: Doc, marks: Marks, fields: Iterable<string> = Object.keys(S)): Map<string, Local> {
  const part: Doc = {}
  // One holding undefined is not there, as in the JSON of it.
  for (const f of fields) if (S[f] !== undefined) part[f] = S[f]
  const places = new Map<string, number>()
  for (const field of placedLists()) {
    const list = part[field]
    if (!Array.isArray(list)) continue
    const { kind } = namesOf(field)
    for (const [id, ord] of placeList(listIds(field, list), one => placeIn(marks, keyOf(kind, one))))
      places.set(keyOf(kind, id), ord)
  }
  const out = new Map<string, Local>()
  for (const { kind, id, data } of splitProfile(part, mapsIn(marks))) {
    const key = keyOf(kind, id)
    if (data === undefined || isUnit(key)) continue
    const ord = hasPlace({ kind, id }) ? (places.get(key) ?? placeIn(marks, key) ?? null) : null
    out.set(key, { kind, id, data, ord })
  }
  return out
}

/** The fields of a copy that these records are in. */
function fieldsOf(keys: Iterable<string>): Set<string> {
  return new Set([...keys].map(key => placeOf(nameOf(key)).field))
}

/** This copy went from `prev` to `S`, by hands on this device, at `now`: every record that differs waits from here on. In
    another order only the place is edited, of each item that got another one. */
export function noteEdits(prev: Doc, S: Doc, marks: Marks, now: number): void {
  const fields = [...new Set([...Object.keys(prev), ...Object.keys(S)])].filter(
    f => prev[f] !== S[f] && isRecordField(f)
  )
  if (!fields.length) return
  const was = recordsIn(prev, marks, fields)
  const is = recordsIn(S, marks, fields)
  const next = { ...marks.pending }
  for (const [key, l] of is) {
    const t = editOf(marks, key, was.get(key), l, now)
    if (t) next[key] = t
  }
  for (const key of was.keys()) {
    if (!is.has(key) && !timesOf(marks, key)?.deleted) next[key] = deletion(marks, key, now)
  }
  marks.pending = next
}

/** The times of a record that is deleted `now`. */
export const deletion = (marks: Marks, key: string, now: number): Times => ({
  ...timesIn(halvesOf(marks, key)),
  at: onTop(now, lastOf(marks, key).at),
  deleted: true
})

/** The times of a record that was `before` and is `l` now; null when neither it nor its place was edited. */
function editOf(marks: Marks, key: string, before: Local | undefined, l: Local, now: number): Times | null {
  const last = halvesOf(marks, key)
  const top = lastOf(marks, key)
  const edited = !before || !!last?.deleted || !sameData(before.data, l.data)
  // Known to nobody, and not edited now either: not this edit's to tell.
  if (!edited && !last) return null
  const moved = l.ord !== null && l.ord !== placeIn(marks, key)
  if (!edited && !moved) return null
  const at = edited ? onTop(now, top.at) : (last?.at ?? 0)
  if (l.ord === null) return { at }
  return { at, ord: l.ord, movedAt: moved ? onTop(now, top.movedAt) : (last?.movedAt ?? null) }
}

/** Only the times of an entry, as an edit that waits has them. */
export const timesIn = (t: Times | undefined): Times => ({
  at: t?.at ?? 0,
  ...(t?.ord == null ? {} : { ord: t.ord, movedAt: t.movedAt ?? null }),
  ...(t?.deleted ? { deleted: true } : {})
})

/** Every record of a copy that nothing is known of, as one nobody edited: it is written where the server has none, and
    never over what it has. A setting at its default was never chosen, and does not go. */
export function noteUnknown(S: Doc, marks: Marks, defaults: Doc): void {
  const next = { ...marks.pending }
  for (const [key, l] of recordsIn(S, marks)) {
    if (timesOf(marks, key) || (l.kind === 'setting' && sameData(l.data, defaults[l.id]))) continue
    next[key] = { at: 0, ...(l.ord === null ? {} : { ord: l.ord, movedAt: 0 }) }
  }
  marks.pending = next
}

/** The first `max` of what waits, whole, but for `not`. `lost`: what waits and is not in the copy, nor deleted in it, which
    only damage does. */
export function toSend(
  S: Doc,
  { confirmed, pending }: Marks,
  max: number,
  not: ReadonlySet<string> = new Set()
): { edits: Edit[]; lost: string[] } {
  const go = Object.entries(pending)
    .filter(([key]) => !not.has(key))
    .slice(0, max)
  const keys = go.map(([key]) => key)
  const here = recordsIn(S, { confirmed, pending }, fieldsOf(keys))
  const [edits, lost]: [Edit[], string[]] = [[], []]
  for (const [key, { at, ord, movedAt, deleted }] of go) {
    const place = ord == null ? {} : { ord, movedAt: movedAt ?? null }
    const l = here.get(key)
    if (deleted) edits.push({ kind: kindOf(key), id: idOf(key), at, deleted, ...place })
    else if (l) edits.push({ kind: l.kind, id: l.id, at, data: l.data, ...place })
    else lost.push(key)
  }
  return { edits, lost }
}

/** What was sent and weighed is what the server has now, or something later that comes in the same answer. It waits no longer,
    unless it was edited since. */
export function confirm(marks: Marks, sent: Edit[], refused: ReadonlySet<string>): void {
  const next = { confirmed: { ...marks.confirmed }, pending: { ...marks.pending } }
  for (const { kind, id, ...e } of sent) {
    const key = keyOf(kind, id)
    if (refused.has(key)) continue
    const p = next.pending[key]
    next.confirmed[key] = { ...timesIn(e), ...broughtIn(p) }
    if (p?.at === e.at && (p.movedAt ?? null) === (e.movedAt ?? null)) drop(next.pending, key)
  }
  Object.assign(marks, next)
}

/** What of an answer was not what this copy had. */
export interface Taken<S> {
  S: S
  /** What was edited here and lost to a later edit elsewhere, as it was here. */
  lost: { key: string; data: unknown }[]
}

/** What waits here (`mine`) against the server's record: what is in it by `at`, its place by `movedAt`. `edited`: what is in
    it is later here; `waits`: what is still to be sent, with the later of each. */
function weigh(mine: Times | undefined, r: TimedRecord) {
  const edited = !!mine && isLater(mine.at, r.at)
  const moved = !!mine && isLater(mine.movedAt, r.movedAt)
  const theirs = timesIn({ ...r, deleted: r.deleted || undefined })
  if (!mine || (!edited && !moved)) return { edited, theirs, waits: null }
  const [content, place] = [edited ? mine : theirs, moved ? mine : theirs]
  return { edited, theirs, waits: timesIn({ ...place, at: content.at, deleted: content.deleted }) }
}

/** The server's records taken into a copy, each unless what waits here is later: what is in it by `at`, its place by
    `movedAt`. `then`: both lists as they were when the answer came, so that an edit that lost is known as one. */
export function takeRecords<S extends object>(S: S, marks: Marks, records: TimedRecord[], then: Marks): Taken<S> {
  const before = recordsIn(S as Doc, marks, fieldsOf(records.map(r => keyOf(r.kind, r.id))))
  const next = { confirmed: { ...marks.confirmed }, pending: { ...marks.pending } }
  const patches: RecordPatch[] = []
  const lost: Taken<S>['lost'] = []
  for (const r of records) {
    const key = keyOf(r.kind, r.id)
    if (isUnit(key)) continue
    const l = before.get(key)
    const { edited, theirs, waits } = weigh(next.pending[key], r)
    next.confirmed[key] = {
      ...theirs,
      ...(r.unread && !l ? { unread: true as const } : {}),
      ...(r.guess ? { guess: true as const } : {})
    }
    if (waits) next.pending[key] = waits
    else drop(next.pending, key)
    if (edited || r.unread) continue
    const same = !!l && !r.deleted && sameData(l.data, r.data)
    if (same) keepBrought(next, then, key)
    else if (l && wasMade(then, key, r)) lost.push({ key, data: l.data })
    if (r.deleted ? l : !same) patches.push({ kind: r.kind, id: r.id, data: r.data, deleted: r.deleted })
  }
  Object.assign(marks, next)
  const patched = patches.length ? patchProfile(S as Doc, patches) : (S as Doc)
  return { S: inOrder(patched, marks, records) as S, lost }
}

/** The lists some records are of, in the order of the places: the same on every device, also where two gave one place. */
function inOrder(S: Doc, marks: Marks, records: TimedRecord[]): Doc {
  let out = S
  for (const field of new Set(records.filter(hasPlace).map(r => placeOf(r).field))) {
    const list = S[field]
    if (!Array.isArray(list)) continue
    const { kind } = namesOf(field)
    const rows = itemsOf(field, list).map(({ id, data }) => ({
      data,
      id,
      ord: placeIn(marks, keyOf(kind, id)) ?? Infinity
    }))
    const sorted = [...rows].sort((a, b) => (a.ord === b.ord ? (a.id < b.id ? -1 : 1) : a.ord - b.ord))
    if (sorted.some((x, i) => x !== rows[i])) out = { ...out, [field]: sorted.map(x => x.data) }
  }
  return out
}

/** The server was put back to an earlier backup: all this device has waits again, as the edits they were. Not `sure` that
    it was: a time that is a guess goes as 0, and so only where the server has nothing. */
export function allAgain(marks: Marks, { sure = true } = {}): void {
  const next = { ...marks.pending }
  for (const [key, t] of Object.entries(marks.confirmed)) {
    if (t.unread || isUnit(key)) continue
    const p = next[key]
    if (!p) next[key] = { ...(t.guess && !sure ? unsure(t) : timesIn(t)), ...broughtIn(t) }
    // Half of an edit from before that: it is all there is of it now.
    else if (t.guess && sure)
      next[key] = { ...p, at: p.at || t.at, ...(p.ord == null ? {} : { movedAt: p.movedAt || t.movedAt }) }
  }
  marks.pending = next
}

/** How many records wait to be sent. */
export const countWaiting = ({ pending, days }: Marks) => Object.keys({ ...pending, ...days }).length
