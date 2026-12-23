/* The gym profile as records (docs/design/SYNC.md). The app keeps one profile document
   (`S`, src/apps/client/store/useStore.ts DEF); the server keeps it as records of a few
   kinds, each with a stable id, one table per kind (src/schema.ts). `splitProfile` turns a
   document into records and `joinProfile` turns records back into the document, losslessly but
   for the order of map keys, so the one-time import, the sync and a full export agree.

   Which field is what is declared in core's synced.ts, and nowhere else. The app imports this file too. */
import { measurementsWithIds } from '@forklift/core/reading-ids'
import { SYNCED, declared, isList, isLocal, isMapped } from '@forklift/core/synced'
import type { Declared, ListOf, MapOf } from '@forklift/core/synced'
import { dailyModeOf, daysFrom, readingRecords } from '@forklift/core/weigh-ins'
import type { WeighInDay } from '@forklift/core/weigh-ins'

export type Kind =
  | 'workout'
  | 'routine'
  | 'exercise'
  | 'programme'
  | 'weigh_in'
  | 'measurement'
  | 'day_form'
  | 'day_note'
  | 'gym_card'
  | 'equipment_profile'
  | 'map_entry'
  | 'setting'

export interface ProfileRecord {
  kind: Kind
  id: string
  /** Position in the document's list, for the lists that have an order of their own; null otherwise. */
  ord: number | null
  data: unknown
}
/** What names a record. */
type Named = Pick<ProfileRecord, 'kind' | 'id'>

type Doc = Record<string, unknown>

/** What the old document sync kept beside the profile: its log of deletions and edits and the reset stamp. Records keep
    their own deletions, so none of it is a record. Nor is a top-level key starting with `_` (`_rev`, `_ts`, `_wid`, ...):
    bookkeeping. */
export const DOC_SYNC = ['deleted', 'edited', 'undone', 'resetAt', 'resetIds'] as const
const docSync = new Set<string>(DOC_SYNC)
/** Whether a top-level key of the document is kept as records. */
export const isRecordField = (field: string) => !isLocal(declared(field)) && !docSync.has(field) && !field.startsWith('_')

const isMap = (v: unknown): v is Doc => !!v && typeof v === 'object' && !Array.isArray(v)

/** The kinds with a table of their own, by the field they are. */
const fieldOfKind = new Map<string, string>(
  Object.entries(SYNCED).flatMap(([field, d]) => {
    const kind = isList(d) ? d.list : isMapped(d) ? d.map : true
    return typeof kind === 'string' ? [[kind, field] as [string, string]] : []
  })
)
/** Where in the document a record is: its field, and its key in that; null for a setting, which is all of its field. */
export function placeOf({ kind, id }: Named): { field: string; key: string | null } {
  if (kind === 'setting') return { field: id, key: null }
  if (kind !== 'map_entry') return { field: fieldOfKind.get(kind) ?? '', key: id }
  const at = id.indexOf(':')
  return { field: id.slice(0, Math.max(0, at)), key: id.slice(at + 1) }
}
/** What the records of a list or a map are named: the kind, and what their id starts with. */
export function namesIn(field: string, d: ListOf | MapOf | undefined): { kind: Kind; prefix: string } {
  const own = isList(d) ? d.list : d?.map
  return typeof own === 'string' ? { kind: own as Kind, prefix: '' } : { kind: 'map_entry', prefix: field + ':' }
}
/** Whether a list has an order of its own, so that its records have places. */
const isPlaced = (d: Declared | undefined): d is ListOf => isList(d) && !d.days
export const hasPlace = (r: Named): boolean => isPlaced(declared(placeOf(r).field))
/** The lists with an order of their own. */
export const placedLists = (): string[] => Object.keys(SYNCED).filter(field => isPlaced(SYNCED[field]))
/** What of the document is a list. */
export const listFields = (): string[] => Object.keys(SYNCED).filter(field => isList(SYNCED[field]))

/** An item of a list by its record: the very item, or a reading of it. */
interface Item {
  /** Its record's id. */
  id: string
  data: unknown
}
// A second item with the same id (an old duplicate) gets `#2`, `#3`, … so none is lost.
function named(items: { id: string; data: unknown }[], own: boolean): Item[] {
  const seen = new Map<string, number>()
  return items.map(({ id, data }) => {
    const n = (seen.get(id) || 0) + 1
    seen.set(id, n)
    if (n === 1) return { id, data }
    const name = id + '#' + n
    // Where the item says its own name, that is the one it has from here on.
    return { id: name, data: own && isMap(data) ? { ...data, id: name } : data }
  })
}
// A list item's id: its own `id`, else its day and the time it was written, else its place.
function itemId(item: unknown, i: number): string {
  if (isMap(item)) {
    if (typeof item.id === 'string' && item.id) return item.id
    if (typeof item.d === 'string') return item.d + (item.t != null ? '|' + String(item.t) : '')
  }
  return '#' + i
}
/** The items of a list as records. `S`: the document it is in, for how the days of weigh-ins are read. */
export function itemsOf(field: string, list: unknown[], S: Doc = {}): Item[] {
  const d = declared(field)
  const { prefix } = namesIn(field, isList(d) ? d : undefined)
  const days = isList(d) ? d.days : undefined
  const all = days === 'readings' ? readingRecords(list, dailyModeOf(S)) : days ? measurementsWithIds(list) : list
  const items =
    days === 'readings' ? (all as Item[]) : (all as unknown[]).map((data, i) => ({ id: itemId(data, i), data }))
  return named(items, !!days).map(x => (prefix ? { ...x, id: prefix + x.id } : x))
}
/** The record id of every item of a list. */
export const listIds = (field: string, list: unknown[]): string[] => itemsOf(field, list).map(x => x.id)

const dayAndTime = (x: unknown) => (isMap(x) ? [String(x.d ?? ''), Number(x.t) || 0] : ['', 0]) as [string, number]
/** Records as the list they make: in the order of their places, or by day. `was`: the list before. */
function listFrom(field: string, items: (Item & { ord?: number | null })[], S: Doc, was: unknown): unknown[] {
  const d = declared(field)
  const days = isList(d) ? d.days : undefined
  const byId = (a: Item, b: Item) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  if (days === 'readings')
    return daysFrom(items, dailyModeOf(S), Array.isArray(was) ? (was as (WeighInDay | null)[]) : [])
  const sorted = days
    ? items
        .map(x => ({ x, at: dayAndTime(x.data) }))
        .sort((a, b) => (a.at[0] < b.at[0] ? -1 : a.at[0] > b.at[0] ? 1 : a.at[1] - b.at[1] || byId(a.x, b.x)))
        .map(({ x }) => x)
    : [...items].sort((a, b) => {
        const [p, q] = [a.ord ?? Infinity, b.ord ?? Infinity]
        return p === q ? byId(a, b) : p - q
      })
  return sorted.map(x => x.data)
}

/** Items as the list they are, in this order; the days of weigh-ins go by day. */
export const listOf = (field: string, items: Item[], S: Doc = {}): unknown[] => {
  const d = declared(field)
  return isList(d) && d.days === 'readings' ? listFrom(field, items, S, null) : items.map(x => x.data)
}

/** The document as records. The running workout and the bookkeeping are left out (isRecordField).
    `alsoMaps`: fields kept as map entries besides the declared ones, for a map a newer version added. */
export function splitProfile(S: Doc, alsoMaps?: ReadonlySet<string>): ProfileRecord[] {
  const out: ProfileRecord[] = []
  for (const [field, value] of Object.entries(S)) {
    if (!isRecordField(field)) continue
    const d = declared(field)
    if (isList(d) && Array.isArray(value)) {
      const { kind } = namesIn(field, d)
      itemsOf(field, value, S).forEach(({ id, data }, i) => out.push({ kind, id, ord: d.days ? null : i, data }))
      continue
    }
    if ((isMapped(d) || (!d && alsoMaps?.has(field))) && isMap(value)) {
      const { kind, prefix } = namesIn(field, isMapped(d) ? d : undefined)
      for (const [key, v] of Object.entries(value)) out.push({ kind, id: prefix + key, ord: null, data: v })
      continue
    }
    out.push({ kind: 'setting', id: field, ord: null, data: value })
  }
  return out
}

/** Records back into the document. Every list and map is there, empty when it has no records. */
export function joinProfile(records: Iterable<ProfileRecord>): Doc {
  const S: Doc = {}
  const lists = new Map<string, (Item & { ord: number | null })[]>()
  for (const [field, d] of Object.entries(SYNCED)) {
    if (isList(d)) lists.set(field, [])
    else if (isMapped(d)) S[field] = {}
  }
  for (const r of records) {
    const { field, key } = placeOf(r)
    if (key === null) S[field] = r.data
    else if (lists.has(field)) lists.get(field)?.push({ ord: r.ord, id: r.id, data: r.data })
    else if (field) {
      const into = isMap(S[field]) ? S[field] : (S[field] = {})
      into[key] = r.data
    }
  }
  for (const [field, items] of lists) S[field] = listFrom(field, items, S, null)
  return S
}

// The two answers of a check-in that were kept the wrong way round before #487 (5 was bad), and what each is now.
const TURNED = { sore: 'fresh', stress: 'calm' } as const

/** A check-in's day (day_form) with high = good for every answer: `sore` and `stress` from an app or a copy from before
    #487 become `fresh` and `calm`. The very same object when it has neither. Migration 0009 does the same to the
    rows that were there, and nothing else knows the old names: a value under one always reads the old way, so none is
    turned round twice. What is no answer from 1 to 5 was never read, and goes. */
export function newDayForm(data: unknown): unknown {
  if (!isMap(data) || !Object.keys(TURNED).some(old => Object.hasOwn(data, old))) return data
  const { sore: _, stress: __, ...rest } = data
  const turned: Doc = {}
  for (const [old, now] of Object.entries(TURNED)) {
    const v = data[old]
    if (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5) turned[now] = 6 - (v as number)
  }
  return { ...turned, ...rest }
}
/** A record's data as this version keeps it, whichever version of the app wrote it. */
export const inNewForm = (kind: string, data: unknown): unknown => (kind === 'day_form' ? newDayForm(data) : data)

const ISO = /^\d{4}-\d{2}-\d{2}$/
const day = (v: unknown) => (typeof v === 'string' && ISO.test(v) ? v : null)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** The columns lifted out of a record's data for queries (src/schema.ts). */
export function liftColumns(kind: Kind, id: string, data: unknown): Record<string, unknown> {
  const d = isMap(data) ? data : {}
  switch (kind) {
    case 'workout': {
      const ids = Array.isArray(d.entries)
        ? d.entries.map(e => (isMap(e) && typeof e.id === 'string' ? e.id : null)).filter((x): x is string => !!x)
        : []
      return { date: day(d.d), exerciseIds: [...new Set(ids)] }
    }
    case 'weigh_in':
      return { date: day(d.d), weight: num(d.w) }
    case 'measurement':
      return { date: day(d.d) }
    case 'day_form':
      return { date: day(id) }
    case 'day_note':
      return { date: day(id), tag: typeof d.tag === 'string' ? d.tag : null }
    case 'map_entry': {
      const at = id.indexOf(':')
      return { map: id.slice(0, at), key: id.slice(at + 1) }
    }
    default:
      return {}
  }
}

/** A record as it changes: written (`data`, and `ord` when it moved) or deleted. */
export interface RecordPatch {
  kind: Kind
  id: string
  ord?: number | null
  data?: unknown
  deleted?: boolean
}

function putOrDelete(m: Doc, key: string, p: RecordPatch) {
  if (p.deleted) delete m[key]
  else m[key] = p.data ?? null
}

/** A list with its patches applied: see patchProfile. */
function patchList(
  field: string,
  stored: unknown,
  ps: RecordPatch[],
  S: Doc,
  ordOf?: (kind: Kind, id: string) => number | null | undefined
): unknown[] {
  const items = itemsOf(field, Array.isArray(stored) ? (stored as unknown[]) : [], S)
  if (!hasPlace(ps[0]!)) {
    const by = new Map(items.map(x => [x.id, x]))
    for (const p of ps) {
      if (p.deleted) by.delete(p.id)
      else by.set(p.id, { id: p.id, data: p.data ?? null })
    }
    return listFrom(field, [...by.values()], S, stored)
  }
  const ord = new Map<string, number | null>()
  const { kind } = ps[0]!
  items.forEach((x, i) => {
    const o = ordOf ? ordOf(kind, x.id) : i
    ord.set(x.id, o ?? null)
  })
  for (const p of ps) {
    const at = items.findIndex(x => x.id === p.id)
    if (p.deleted) {
      if (at >= 0) items.splice(at, 1)
      ord.delete(p.id)
      continue
    }
    const want = p.ord ?? null
    if (at >= 0 && (p.ord === undefined || want === ord.get(p.id))) {
      items[at] = { id: p.id, data: p.data ?? null }
      continue
    }
    if (at >= 0) items.splice(at, 1)
    ord.set(p.id, want)
    const before =
      want == null
        ? -1
        : items.findIndex(x => {
            const o = ord.get(x.id)
            return o != null && o > want
          })
    items.splice(before < 0 ? items.length : before, 0, { id: p.id, data: p.data ?? null })
  }
  return items.map(x => x.data)
}

/** The document with some records written or deleted, in place: what is not a record (the
    running workout, the bookkeeping) stays as it was, and so does every list's order but for the
    items written with a new `ord`, which go before the first item placed after them. A list by days stays by day. `ordOf`
    gives an item's place as the server has it (default: its index in the list). */
export function patchProfile(
  S: Doc,
  patches: Iterable<RecordPatch>,
  ordOf?: (kind: Kind, id: string) => number | null | undefined
): Doc {
  const out: Doc = { ...S }
  const lists = new Map<string, RecordPatch[]>()
  const copied = new Set<string>()
  const mapOf = (field: string): Doc => {
    if (!copied.has(field)) {
      out[field] = isMap(out[field]) ? { ...(out[field] as Doc) } : {}
      copied.add(field)
    }
    return out[field] as Doc
  }
  for (const p of patches) {
    const { field, key } = placeOf(p)
    if (key === null) putOrDelete(out, field, p)
    else if (isList(declared(field))) {
      const ps = lists.get(field)
      if (ps) ps.push(p)
      else lists.set(field, [p])
    }
    else if (field) putOrDelete(mapOf(field), key, p)
  }
  for (const [field, ps] of lists) out[field] = patchList(field, S[field], ps, out, ordOf)
  // The value of each day goes by a setting.
  if (out.bwDaily !== S.bwDaily && !lists.has('bodyweight') && Array.isArray(out.bodyweight))
    out.bodyweight = listFrom('bodyweight', itemsOf('bodyweight', out.bodyweight, out), out, out.bodyweight)
  return out
}

/** New places for a list's items, so that the places run in the list's order: an item keeps the
    place it has (`known`) while that is after the one before it, and every other item gets one
    between its neighbours. Returns only the items whose place changes. Places are numbers, so an
    item can always go between two others without moving them. Two of one place, as two devices that
    log at once give, are in order by their ids (joinProfile): nobody moved them. */
export function placeList(ids: string[], known: (id: string) => number | null | undefined): Map<string, number> {
  const out = new Map<string, number>()
  let [last, before] = [-Infinity, '']
  for (const [i, id] of ids.entries()) {
    const k = known(id)
    if (k != null && (k > last || (k === last && before < id))) {
      ;[last, before] = [k, id]
      continue
    }
    let next: number | undefined
    for (const later of ids.slice(i + 1)) {
      const kj = known(later)
      if (kj != null && kj > last) {
        next = kj
        break
      }
    }
    const o =
      last === -Infinity ? (next === undefined ? i : next - 1) : next === undefined ? last + 1 : (last + next) / 2
    out.set(id, o)
    ;[last, before] = [o, id]
  }
  return out
}

/** What the server answers (`error`) to a change whose weights are in the unit the profile is no longer in. */
export const OTHER_UNIT = 'the profile is in the other unit'
