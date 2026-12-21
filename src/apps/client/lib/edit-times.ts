/* When each record was last edited here (#440, #443). A conflict goes to the later edit, so a change has
   to go out with the time of its own edit: with the time of the last edit of anything, an old change won
   over a newer one from another device. The times are kept beside `known` (gym_records) until the server
   has settled the record.

   - noteEdits: a change to the copy, from what it was to what it is.
   - firstEdits, withUntimed: changes with no time kept, from before there were any or not saved.
   - convertEdits, editsAfterMending: the copy changed without an edit, and the edits stay what they were.
   - noteSent: a batch goes out, and what is edited from here on is a later edit (`again`).
   - correctTimes: this device's clock turned out to be wrong.

   An entry holds the hash of what its edit left, so one the copy moved on from in another way (an
   older copy put back, another tab's merged in) is not read as the time of what is there now. */
import { isRecordField, LIST_KINDS, listIds, placeList, splitProfile } from './profile-records.ts'
import type { Kind, ProfileRecord, RecordPatch } from './profile-records.ts'
import {
  DEFAULT_AT,
  differs,
  drop,
  editOf,
  hashOf,
  isDefault,
  keyOf,
  knownMaps,
  latestOf,
  localRecords,
  pendingChanges,
  sentHash
} from './record-sync.ts'
import type { Change, Edit, Edits, Known, KnownRecord, Local, SyncedRecord } from './record-sync.ts'
import type { Broken } from './saved-data.ts'

type Doc = Record<string, unknown>

/** What the edits are read beside: what the server has settled, and what is on its way. */
export interface Standing {
  known: Known
  edits: Edits
  inflight: Change[] | null
  defaults?: Doc
}

// The same data whatever the order of its keys, most often the very same text; a key holding undefined is no key, as in hashOf.
function sameData(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b) || sameInside(a, b)
}
function sameInside(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  let n = 0
  for (const k in a) {
    const v = (a as Doc)[k]
    if (v === undefined) continue
    n++
    if (!sameInside(v, (b as Doc)[k])) return false
  }
  for (const k in b) if ((b as Doc)[k] !== undefined) n--
  return n === 0
}

interface Placed extends ProfileRecord {
  key: string
}
/** The records of some of a copy's fields, each list item with the place the server has it at, or should. */
function recordsIn(S: Doc, fields: string[], known: Known, maps: ReadonlySet<string>): Map<string, Placed> {
  const part: Doc = {}
  const places = new Map<Kind, Map<string, number>>()
  for (const f of fields) if (f in S) part[f] = S[f]
  for (const [kind, field] of Object.entries(LIST_KINDS) as [Kind, string][]) {
    const list = part[field]
    if (Array.isArray(list))
      places.set(
        kind,
        placeList(listIds(list), id => known[keyOf(kind, id)]?.o)
      )
  }
  const out = new Map<string, Placed>()
  for (const r of splitProfile(part, maps)) {
    const key = keyOf(r.kind, r.id)
    const placed = places.get(r.kind)
    out.set(key, { ...r, key, ord: placed ? (placed.get(r.id) ?? known[key]?.o ?? null) : null })
  }
  return out
}

export interface EditTime extends Pick<Edit, 'at' | 'early'> {
  /** The hash of what a record of the copy before the edit is after a switch to the other unit. */
  turned?: (r: ProfileRecord) => string
}

/** The edits after this copy went from `prev` to `S` at `at`: every record that differs was edited then.
    One put back as the server has it, and never sent otherwise, is no edit any more. */
export function noteEdits(
  prev: Doc,
  S: Doc,
  { known, edits, inflight, defaults = {} }: Standing,
  { at, early, turned }: EditTime
): Edits {
  const fields = changedFields(prev, S)
  if (!fields.length) return edits
  const maps = knownMaps(known)
  const was = recordsIn(prev, fields, known, maps)
  const now = recordsIn(S, fields, known, maps)
  const sent = new Set(inflight?.map(c => keyOf(c.kind, c.id)))
  const kept = sameOrder(was, now)
  let next = edits
  const note = (key: string, before: Placed | undefined, r: Placed | undefined) => {
    if (next === edits) next = { ...edits }
    const l: Local | undefined = r && { kind: r.kind, id: r.id, data: r.data, ord: r.ord, h: hashOf(r.data) }
    const e = edits[key]
    const last = editOf(edits, key, before && { h: hashOf(before.data) })
    const again = !!last?.again || sent.has(key)
    if (!again && !sent.has(key) && isSettled(l, known[key], defaults)) drop(next, key)
    else
      next[key] = withTurned(
        entry({ at, early }, l?.h ?? '', again),
        turnedBase(before, known[key], turned) ?? e?.turned
      )
  }
  for (const [key, r] of now) {
    const before = was.get(key)
    if (!before || (before.ord !== r.ord && !kept.has(r.kind)) || !sameData(before.data, r.data)) note(key, before, r)
  }
  for (const [key, before] of was) if (!now.has(key)) note(key, before, undefined)
  return next
}

const changedFields = (prev: Doc, S: Doc) =>
  [...new Set([...Object.keys(prev), ...Object.keys(S)])].filter(f => prev[f] !== S[f] && isRecordField(f))

/** What the version an edit is made on becomes in the other unit, read off the record before the edit. */
const turnedBase = (before: Placed | undefined, k: KnownRecord | undefined, turned: EditTime['turned']) =>
  before && k && turned && hashOf(before.data) === k.h ? { v: k.v, h: turned(before) } : undefined

const withTurned = (e: Edit, turned: Edit['turned']): Edit => (turned ? { ...e, turned } : e)

const isSettled = (l: Local | undefined, k: KnownRecord | undefined, defaults: Doc) =>
  l ? !differs(l, k) || isDefault(l, k, defaults) : !k || !!k.unread

/** The lists whose items stand in the order they did: one added or taken off moves none of the others, though the
    place worked out for another may change with it. */
function sameOrder(was: Map<string, Placed>, now: Map<string, Placed>): Set<Kind> {
  const order = (kind: Kind, of: Map<string, Placed>, other: Map<string, Placed>) =>
    [...of.values()].filter(r => r.kind === kind && other.has(r.key)).map(r => r.key)
  const kept = (Object.keys(LIST_KINDS) as Kind[]).filter(kind => {
    const before = order(kind, was, now)
    return order(kind, now, was).every((key, i) => key === before[i])
  })
  return new Set(kept)
}

const entry = ({ at, early }: Pick<Edit, 'at' | 'early'>, h: string, again: boolean): Edit => ({
  at,
  h,
  ...(again ? { again } : {}),
  ...(early === undefined ? {} : { early })
})

/** The edits of a copy from before their times were kept: whatever it has not sent, last changed at `at`. What
    is on its way was edited again when the copy has something else by now, unless a unit switch since then
    may be what changed it. */
export function firstEdits(S: Doc, { known, inflight, defaults }: Omit<Standing, 'edits'>, at: number): Edits {
  const out: Edits = {}
  const local = localRecords(S, known)
  for (const c of pendingChanges(S, known, at, () => '', { defaults, movedAt: at }))
    if (c.at !== DEFAULT_AT) out[keyOf(c.kind, c.id)] = { at, h: sentHash(c) }
  const switched = Number((S.unitSet as { at?: unknown } | undefined)?.at) || 0
  for (const c of inflight ?? []) {
    const key = keyOf(c.kind, c.id)
    const h = local.get(key)?.h ?? ''
    if (h === sentHash(c)) {
      if (out[key]) out[key].at = c.at
    } else if (out[key] || (!h && !known[key]))
      out[key] = switched > c.at && h ? { at: c.at, h } : { at, h, again: true }
  }
  return out
}

/** The edits with one for every change `edits` says nothing of, made at `at`: before the copy is converted, or such
    a change could not be told from what only the switch changed. */
export function withUntimed(S: Doc, { known, edits, inflight, defaults }: Standing, at: number): Edits {
  const sent = new Map(inflight?.map(c => [keyOf(c.kind, c.id), c]))
  const out: Edits = { ...edits }
  for (const c of pendingChanges(S, known, at, () => '', { defaults, edits })) {
    const key = keyOf(c.kind, c.id)
    const h = sentHash(c)
    if (c.at === DEFAULT_AT || edits[key]?.h === h) continue
    const s = sent.get(key)
    if (s && sentHash(s) === h) out[key] = { at: s.at, h }
    else out[key] = { at, h, ...(s ? { again: true } : {}) }
  }
  return out
}

/** The edits after a unit switch was carried out on this copy, one made here or on another device: they stay the
    edits they were, and what only that changed is none: it loses to any edit it meets (DEFAULT_AT). For a switch
    made elsewhere, `known` is as knownAfterConversion leaves it. */
export function convertEdits(before: Doc, after: Doc, { known, edits, inflight, defaults = {} }: Standing): Edits {
  const was = localRecords(before, known)
  const sent = new Map(inflight?.map(c => [keyOf(c.kind, c.id), c.at]))
  const out: Edits = { ...edits }
  for (const [key, l] of localRecords(after, known)) {
    const old = was.get(key)
    if (old?.h === l.h) continue
    const e = editOf(edits, key, old)
    // Converted there and back before it was sent: as the server has it again.
    const undone = e?.at === DEFAULT_AT && !sent.has(key) && !differs(l, known[key])
    if (e && !undone) out[key] = { ...e, h: l.h }
    else if (sent.has(key) || (differs(l, known[key]) && !isDefault(l, known[key], defaults)))
      out[key] = { at: sent.get(key) ?? DEFAULT_AT, h: l.h }
    else drop(out, key)
  }
  return out
}

type Turned = (r: Pick<SyncedRecord, 'kind' | 'id' | 'data'>, back?: boolean) => string
/** Whether a record the server has by now, of hash `h`, is only the version the edit `e` was made on in the other
    unit: the one known, or what the batch on its way (`c`) made. */
function onlyConverted(h: string, e: Edit, k: KnownRecord | undefined, c: Change | undefined, turned: Turned): boolean {
  if (k && (h === k.h || (e.turned?.v === k.v && e.turned.h === h))) return true
  return !!c && !c.deleted && !!e.again && (h === sentHash(c) || h === turned({ kind: c.kind, id: c.id, data: c.data }))
}

/** What is noted once a unit switch made on another device has come in with `records`: with an older version of the
    app it wrote every record with a weight in it anew, at the time of the switch, and that is no edit. So where nothing else happened to a record
    since the version an edit here was made on (or since what is on its way, for a later one), that edit is one of
    the version the switch made. The server then takes it, and an edit made after the switch still wins over it.
    `turned`: the hash of a record's data once it goes over to the unit switched to, or back from it (`back`). */
export function editsPastSwitch(
  { known, edits, inflight }: Standing,
  records: SyncedRecord[],
  turned: Turned
): Omit<Standing, 'defaults'> {
  const next = { known: { ...known }, edits: { ...edits }, inflight: inflight && [...inflight] }
  for (const [key, r] of latestOf(records)) {
    const [e, k] = [edits[key], known[key]]
    if (!e || e.at === DEFAULT_AT || r.deleted || r.version <= (k?.v ?? 0)) continue
    const h = hashOf(r.data)
    const at = inflight?.findIndex(c => keyOf(c.kind, c.id) === key) ?? -1
    const c = inflight?.[at]
    if (!onlyConverted(h, e, k, c, turned)) continue
    next.known[key] = { v: r.version, h, o: r.ord }
    next.edits[key] = { ...e, ...(c ? { again: true } : {}), turned: { v: r.version, h: turned(r, true) } }
    // Whatever that batch is answered, it is about an older version.
    if (c && next.inflight) next.inflight[at] = { ...c, seen: r.version }
  }
  return next
}

/** What this copy holds edited and not settled, as changes to put onto another copy, each on the version it was
    made on and with its entry of `edits`. */
export function unsettled(S: Doc, known: Known, edits: Edits) {
  const local = localRecords(S, known)
  const of = (key: string): RecordPatch => {
    const l = local.get(key)
    if (l) return { kind: l.kind, id: l.id, ord: l.ord, data: l.data }
    const at = key.indexOf(':')
    return { kind: key.slice(0, at) as Kind, id: key.slice(at + 1), deleted: true }
  }
  return Object.entries(edits)
    .filter(([key]) => editOf(edits, key, local.get(key)))
    .map(([key, edit]) => ({ key, patch: of(key), edit, base: known[key] }))
}

/** The edits after this copy (`S`) was mended on load. An edit whose record lost nothing is still that edit; of
    the others the record says nothing any more, and what went back in for them (`restored`) is on its way. What is
    left of one the server was not known to have goes there as no edit: it may have all of it. */
export function editsAfterMending(
  S: Doc,
  known: Known,
  edits: Edits,
  broken: Broken[],
  restored?: ReadonlySet<string>
): Edits {
  const local = localRecords(S, known)
  const out: Edits = { ...edits }
  for (const b of broken)
    for (const key of b.whole ? Object.keys(edits).filter(k => k.startsWith(b.key)) : [b.key]) {
      const l = local.get(key)
      const e = out[key]
      if (l && b.lost && !known[key] && !restored?.has(key)) {
        out[key] = { at: DEFAULT_AT, h: l.h }
        continue
      }
      if (!e) continue
      // Noted of it as it was, or as it is mended (by an earlier start, or in a copy the edit was noted beside).
      if (l && !b.whole && !b.lost && !b.gone && (e.h === hashOf(b.data) || e.h === l.h)) out[key] = { ...e, h: l.h }
      else drop(out, key)
    }
  return out
}

/** The edits as `batch`, the first of `pending`, goes out: nothing in it was edited since. */
export function noteSent(edits: Edits, pending: Change[], batch: Change[]): Edits {
  const sent = new Set(batch)
  const out: Edits = {}
  for (const c of pending) {
    const key = keyOf(c.kind, c.id)
    const h = sentHash(c)
    if (c.at === DEFAULT_AT && (sent.has(c) || edits[key]?.h !== h)) continue
    const e = edits[key]
    out[key] = withTurned(entry(c, h, !sent.has(c) && e?.h === h && !!e.again), e?.turned)
  }
  return out
}

/** Every record as one to send though nothing of it was edited. */
export const sentAnew = (S: Doc, known: Known): Edits =>
  Object.fromEntries([...localRecords(S, known)].map(([key, { h }]) => [key, { at: DEFAULT_AT, h }]))

/** The edits when all of them were made once more, at `time`. */
export function editedAgain(edits: Edits, inflight: Change[] | null, time: EditTime): Edits {
  const sent = new Set(inflight?.map(c => keyOf(c.kind, c.id)))
  return Object.fromEntries(
    Object.entries(edits).map(([key, e]) => [key, withTurned(entry(time, e.h, sent.has(key)), e.turned)])
  )
}

type Timed = Pick<Edit, 'at' | 'early'>
/** Whether a time was read off a clock that had been put back, and the server's has not been asked since. */
export const isEarly = (x: Timed) => x.early !== undefined

/** The times that cannot be right moved by as much as this device's clock turned out to be off (`moved`), now
    that the server's says `now`: one in the future, and one from before an answer the edit came after. Where
    that does not fit either, the edit was made at some time until now. */
export function correctTimes<T extends Timed>(x: T, moved: number, now: number): T {
  if (!isEarly(x) && x.at <= now) return x
  const { early = 0, ...rest } = x
  const at = x.at + moved
  return { ...rest, at: at >= early && at <= now ? at : now } as T
}
