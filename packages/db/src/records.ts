/* The gym profile as records (docs/WAVE3.md, per-record sync). The app keeps one profile document
   (`S`, apps/gym/frontend/src/store/useStore.js DEF); the server keeps it as records of a few
   kinds, each with a stable id, one table per kind (src/schema.ts). `splitProfile` turns a
   document into records and `joinProfile` turns records back into the document, losslessly but
   for the order of map keys, so the one-time import, the sync and a full export agree.

   No dependencies: the app's outbox imports this file too. */

export type Kind =
  | 'workout' | 'routine' | 'exercise' | 'programme' | 'weigh_in' | 'measurement'
  | 'day_form' | 'day_note' | 'gym_card' | 'equipment_profile' | 'map_entry' | 'setting'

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
  equipment_profile: 'equipProfiles',
} as const satisfies Partial<Record<Kind, string>>

/** Maps of the document with a table of their own, each key one record (the key is the id). */
export const MAP_KINDS = {
  programme: 'programmes',
  day_form: 'dayForm',
  day_note: 'dayNotes',
} as const satisfies Partial<Record<Kind, string>>

/** Maps whose every key is one `map_entry` record, `<map>:<key>`: the stamped maps of
    lib/sync-merge.js (STAMPED_MAPS) and the per-exercise maps. */
export const ENTRY_MAPS = [
  'exWeights', 'exNotes', 'exAliases', 'exShownName', 'barWeights',
  'balanceOverrides', 'loadKind', 'plates', 'dbLoad', 'dumbbells', 'stackWeights', 'exUnit',
  'dayPhotos', 'exMerged', 'exGym', 'sessionTargets', 'exMedia', 'recoverySessions', 'gymNotes',
  'journalFolders', 'activities',
] as const

/** Never leaves the device: the running workout, and the revision of the old document sync. */
export const LOCAL_ONLY = ['active', '_rev'] as const

const isMap = (v: unknown): v is Doc => !!v && typeof v === 'object' && !Array.isArray(v)
const listKindOf = Object.fromEntries(Object.entries(LIST_KINDS).map(([k, f]) => [f, k])) as Record<string, Kind>
const mapKindOf = Object.fromEntries(Object.entries(MAP_KINDS).map(([k, f]) => [f, k])) as Record<string, Kind>
const entryMaps = new Set<string>(ENTRY_MAPS)
const localOnly = new Set<string>(LOCAL_ONLY)

// A list item's id: its own `id`, else (weigh-ins, measurements) its day and the time it was
// written. A second item with the same id (an old duplicate) gets `#2`, `#3`, … so none is lost.
function itemId(item: unknown, i: number): string {
  if (isMap(item)) {
    if (typeof item.id === 'string' && item.id) return item.id
    if (typeof item.d === 'string') return item.d + (item.t != null ? '|' + String(item.t) : '')
  }
  return '#' + i
}

/** The document as records. The running workout and the old revision are left out. */
export function splitProfile(S: Doc): ProfileRecord[] {
  const out: ProfileRecord[] = []
  for (const [field, value] of Object.entries(S)) {
    if (localOnly.has(field)) continue
    const lk = listKindOf[field]
    if (lk && Array.isArray(value)) {
      const seen = new Map<string, number>()
      value.forEach((item, i) => {
        let id = itemId(item, i)
        const n = (seen.get(id) || 0) + 1
        seen.set(id, n)
        if (n > 1) id += '#' + n
        out.push({ kind: lk, id, ord: i, data: item })
      })
      continue
    }
    const mk = mapKindOf[field]
    if (mk && isMap(value)) {
      for (const [key, v] of Object.entries(value)) out.push({ kind: mk, id: key, ord: null, data: v })
      continue
    }
    if (entryMaps.has(field) && isMap(value)) {
      for (const [key, v] of Object.entries(value)) out.push({ kind: 'map_entry', id: field + ':' + key, ord: null, data: v })
      continue
    }
    out.push({ kind: 'setting', id: field, ord: null, data: value })
  }
  return out
}

/** Records back into the document. Every list and map kind is there, empty when it has no records. */
export function joinProfile(records: Iterable<ProfileRecord>): Doc {
  const S: Doc = {}
  const lists: Record<string, { ord: number, id: string, data: unknown }[]> = {}
  for (const f of Object.values(LIST_KINDS)) lists[f] = []
  for (const f of Object.values(MAP_KINDS)) S[f] = {}
  for (const f of ENTRY_MAPS) S[f] = {}
  for (const r of records) {
    if (r.kind === 'setting') { S[r.id] = r.data; continue }
    if (r.kind === 'map_entry') {
      const at = r.id.indexOf(':')
      if (at < 0) continue
      const map = r.id.slice(0, at)
      const into = isMap(S[map]) ? S[map] : (S[map] = {})
      into[r.id.slice(at + 1)] = r.data
      continue
    }
    if (r.kind in MAP_KINDS) { (S[MAP_KINDS[r.kind as keyof typeof MAP_KINDS]] as Doc)[r.id] = r.data; continue }
    if (r.kind in LIST_KINDS) lists[LIST_KINDS[r.kind as keyof typeof LIST_KINDS]]!.push({ ord: r.ord ?? Infinity, id: r.id, data: r.data })
  }
  for (const [f, items] of Object.entries(lists)) {
    items.sort((a, b) => a.ord - b.ord || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    S[f] = items.map(x => x.data)
  }
  return S
}

const ISO = /^\d{4}-\d{2}-\d{2}$/
const day = (v: unknown) => (typeof v === 'string' && ISO.test(v) ? v : null)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** The columns lifted out of a record's data for queries (src/schema.ts). */
export function liftColumns(kind: Kind, id: string, data: unknown): Record<string, unknown> {
  const d = isMap(data) ? data : {}
  switch (kind) {
    case 'workout': {
      const ids = Array.isArray(d.entries) ? d.entries.map(e => (isMap(e) && typeof e.id === 'string' ? e.id : null)).filter((x): x is string => !!x) : []
      return { date: day(d.d), exerciseIds: [...new Set(ids)] }
    }
    case 'weigh_in': return { date: day(d.d), weight: num(d.w) }
    case 'measurement': return { date: day(d.d) }
    case 'day_form': return { date: day(id) }
    case 'day_note': return { date: day(id), tag: typeof d.tag === 'string' ? d.tag : null }
    case 'map_entry': { const at = id.indexOf(':'); return { map: id.slice(0, at), key: id.slice(at + 1) } }
    default: return {}
  }
}
