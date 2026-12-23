/* The gym profile as records (docs/design/SYNC.md). The app keeps one profile document
   (`S`, src/apps/client/store/useStore.ts DEF); the server keeps it as records of a few
   kinds, each with a stable id, one table per kind (src/schema.ts). `splitProfile` turns a
   document into records and `joinProfile` turns records back into the document, losslessly but
   for the order of map keys, so the one-time import, the sync and a full export agree.

   No dependencies: the app's outbox imports this file too. */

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
  /** Position in the document's list, for the kinds that are lists; null otherwise. */
  ord: number | null
  data: unknown
}

type Doc = Record<string, unknown>

/** Lists of the document, each item one record. */
export const LIST_KINDS = {
  workout: 'workouts',
  routine: 'routines',
  exercise: 'customEx',
  weigh_in: 'bodyweight',
  measurement: 'measurements',
  gym_card: 'gymCards',
  equipment_profile: 'equipProfiles'
} as const satisfies Partial<Record<Kind, string>>

/** Maps of the document with a table of their own, each key one record (the key is the id). */
export const MAP_KINDS = {
  programme: 'programmes',
  day_form: 'dayForm',
  day_note: 'dayNotes'
} as const satisfies Partial<Record<Kind, string>>

/** Maps whose every key is one `map_entry` record, `<map>:<key>`: the stamped maps of
    lib/sync-merge.ts (STAMPED_MAPS) and the per-exercise maps. */
export const ENTRY_MAPS = [
  'exWeights',
  'exNotes',
  'exAliases',
  'exShownName',
  'barWeights',
  'balanceOverrides',
  'loadKind',
  'plateUse',
  'plates',
  'dbLoad',
  'dumbbells',
  'stackWeights',
  'exUnit',
  'liftKind',
  'dayPhotos',
  'exMerged',
  'exHidden',
  'exHideRules',
  'exGym',
  'sessionTargets',
  'exMedia',
  'recoverySessions',
  'gymNotes',
  'journalFolders',
  'activities',
  'bodyComp'
] as const

/** Never leaves the device: the running workout. */
export const LOCAL_ONLY = ['active'] as const
const localOnly = new Set<string>(LOCAL_ONLY)

/** What the old document sync keeps beside the profile (src/services/api/sync-stamps.js): its log of
    deletions and edits and the reset stamp. Records keep their own deletions, so none of it is a
    record. Nor is a top-level key starting with `_` (`_rev`, `_ts`, `_wid`, ...): bookkeeping. */
export const DOC_SYNC = ['deleted', 'edited', 'undone', 'resetAt', 'resetIds'] as const

const docSync = new Set<string>(DOC_SYNC)
/** Whether a top-level key of the document is kept as records. */
export const isRecordField = (field: string) => !localOnly.has(field) && !docSync.has(field) && !field.startsWith('_')

const isMap = (v: unknown): v is Doc => !!v && typeof v === 'object' && !Array.isArray(v)
const listKindOf = Object.fromEntries(Object.entries(LIST_KINDS).map(([k, f]) => [f, k])) as Record<string, Kind>
const mapKindOf = Object.fromEntries(Object.entries(MAP_KINDS).map(([k, f]) => [f, k])) as Record<string, Kind>
const entryMaps = new Set<string>(ENTRY_MAPS)

// A list item's id: its own `id`, else (weigh-ins, measurements) its day and the time it was
// written. A second item with the same id (an old duplicate) gets `#2`, `#3`, … so none is lost.
function itemId(item: unknown, i: number): string {
  if (isMap(item)) {
    if (typeof item.id === 'string' && item.id) return item.id
    if (typeof item.d === 'string') return item.d + (item.t != null ? '|' + String(item.t) : '')
  }
  return '#' + i
}

/** The record id of every item of a list: its `id`, or its date (and time), or its place; a
    repeated one gets `#2`, `#3`, ... */
export function listIds(list: unknown[]): string[] {
  const seen = new Map<string, number>()
  return list.map((item, i) => {
    const id = itemId(item, i)
    const n = (seen.get(id) || 0) + 1
    seen.set(id, n)
    return n > 1 ? id + '#' + n : id
  })
}

/** The document as records. The running workout and the bookkeeping are left out (isRecordField).
    `alsoMaps`: fields kept as map entries besides ENTRY_MAPS, for a map a newer version added. */
export function splitProfile(S: Doc, alsoMaps?: ReadonlySet<string>): ProfileRecord[] {
  const out: ProfileRecord[] = []
  for (const [field, value] of Object.entries(S)) {
    if (!isRecordField(field)) continue
    const lk = listKindOf[field]
    if (lk && Array.isArray(value)) {
      const ids = listIds(value)
      value.forEach((item, i) => out.push({ kind: lk, id: ids[i]!, ord: i, data: item }))
      continue
    }
    const mk = mapKindOf[field]
    if (mk && isMap(value)) {
      for (const [key, v] of Object.entries(value)) out.push({ kind: mk, id: key, ord: null, data: v })
      continue
    }
    if ((entryMaps.has(field) || alsoMaps?.has(field)) && isMap(value)) {
      for (const [key, v] of Object.entries(value))
        out.push({ kind: 'map_entry', id: field + ':' + key, ord: null, data: v })
      continue
    }
    out.push({ kind: 'setting', id: field, ord: null, data: value })
  }
  return out
}

/** Records back into the document. Every list and map kind is there, empty when it has no records. */
export function joinProfile(records: Iterable<ProfileRecord>): Doc {
  const S: Doc = {}
  const lists: Record<string, { ord: number; id: string; data: unknown }[]> = {}
  for (const f of Object.values(LIST_KINDS)) lists[f] = []
  for (const f of Object.values(MAP_KINDS)) S[f] = {}
  for (const f of ENTRY_MAPS) S[f] = {}
  for (const r of records) {
    if (r.kind === 'setting') {
      S[r.id] = r.data
      continue
    }
    if (r.kind === 'map_entry') {
      const at = r.id.indexOf(':')
      if (at < 0) continue
      const map = r.id.slice(0, at)
      const into = isMap(S[map]) ? S[map] : (S[map] = {})
      into[r.id.slice(at + 1)] = r.data
      continue
    }
    if (r.kind in MAP_KINDS) {
      ;(S[MAP_KINDS[r.kind as keyof typeof MAP_KINDS]] as Doc)[r.id] = r.data
      continue
    }
    if (r.kind in LIST_KINDS)
      lists[LIST_KINDS[r.kind as keyof typeof LIST_KINDS]]!.push({ ord: r.ord ?? Infinity, id: r.id, data: r.data })
  }
  for (const [f, items] of Object.entries(lists)) {
    items.sort((a, b) => a.ord - b.ord || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    S[f] = items.map(x => x.data)
  }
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
  stored: unknown,
  kind: Kind,
  ps: RecordPatch[],
  ordOf?: (kind: Kind, id: string) => number | null | undefined
): unknown[] {
  const list = Array.isArray(stored) ? (stored as unknown[]) : []
  const ids = listIds(list)
  const items = list.map((data, i) => ({ id: ids[i]!, data }))
  const ord = new Map<string, number | null>()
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
    items written with a new `ord`, which go before the first item placed after them. `ordOf`
    gives an item's place as the server has it (default: its index in the list). */
export function patchProfile(
  S: Doc,
  patches: Iterable<RecordPatch>,
  ordOf?: (kind: Kind, id: string) => number | null | undefined
): Doc {
  const out: Doc = { ...S }
  const lists = new Map<Kind, RecordPatch[]>()
  const copied = new Set<string>()
  const mapOf = (field: string): Doc => {
    if (!copied.has(field)) {
      out[field] = isMap(out[field]) ? { ...(out[field] as Doc) } : {}
      copied.add(field)
    }
    return out[field] as Doc
  }
  for (const p of patches) {
    if (p.kind === 'setting') {
      putOrDelete(out, p.id, p)
      continue
    }
    if (p.kind === 'map_entry') {
      const at = p.id.indexOf(':')
      if (at >= 0) putOrDelete(mapOf(p.id.slice(0, at)), p.id.slice(at + 1), p)
      continue
    }
    if (p.kind in MAP_KINDS) {
      putOrDelete(mapOf(MAP_KINDS[p.kind as keyof typeof MAP_KINDS]), p.id, p)
      continue
    }
    if (p.kind in LIST_KINDS) {
      const l = lists.get(p.kind) || []
      l.push(p)
      lists.set(p.kind, l)
    }
  }
  for (const [kind, ps] of lists) {
    const field = LIST_KINDS[kind as keyof typeof LIST_KINDS]
    out[field] = patchList(S[field], kind, ps, ordOf)
  }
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
