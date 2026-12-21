/* Per-record sync, the app's side (root docs/design/SYNC.md). The app keeps its profile document; what
   it shares with the server is the document as records (profile-records.ts), each with the
   version the server gave it. `known` is what this device last agreed with the server about each
   record: its version, a hash of its data and its place in its list.

   - pendingChanges: the records this copy holds differently from `known`, as changes to send
     (deletions included), each made on the version this device last saw.
   - applyResults: the server's answer to those: a change written moves `known` on; one that lost
     to a later edit elsewhere ('kept') takes the server's record into the copy.
   - applyPulled: records the server has had written since this device last asked. A record this
     copy has changed and not yet sent stays as this copy has it: its change goes out on the
     version it was made on, and the server decides. The server's is then not taken yet, so the
     cursor stays before it (`held`) and the next pull brings it again. On the first pull (`adopt`)
     the server's records win, and what only this device has goes up after.

   Each record's own last edit has its time (`edits`, lib/edit-times.ts), and that is the `at` its
   change goes out with. A record edited after a batch with it was sent (`again`) is not settled by
   that batch's answer: it stays as it is here, and goes out next, with its own time, on the version
   it was made on, so that the server weighs it too (#440, #443).

   A setting an update added starts at its default here (the store's DEF), which nobody chose:
   `defaults` tells those apart. It is sent as the oldest edit there can be, so any choice made
   on another device stays, and a pulled one is taken. */
import { LIST_KINDS, joinProfile, listIds, patchProfile, placeList, splitProfile } from './profile-records.ts'
import type { Kind, RecordPatch } from './profile-records.ts'
import type { Broken } from './saved-data.ts'

export interface KnownRecord {
  v: number
  h: string
  o: number | null
  /** The server has it and this copy does not, because it could not be read (lib/saved-data.ts):
      its absence here is not a deletion. */
  unread?: boolean
}
export type Known = Record<string, KnownRecord>
/** The last edit made here of a record, for as long as the server has not settled it. */
export interface Edit {
  /** When, on the server's clock. */
  at: number
  /** The record as that edit left it (its hash, '' once deleted): an entry this copy no longer matches
      says nothing of it. */
  h: string
  /** Made after a batch with the record was sent: that batch's answer does not settle it. */
  again?: true
  /** `at` was before the server's last answer, given at this time: this device's clock was put back. */
  early?: number
}
export type Edits = Record<string, Edit>
export interface SyncedRecord {
  kind: Kind
  id: string
  version: number
  seq: number
  ord: number | null
  deleted: boolean
  data: unknown
  /** Set on this device: there is no reading its data (lib/saved-data.ts checkRecords). */
  unread?: boolean
}
export interface Change {
  opId: string
  kind: Kind
  id: string
  baseVersion: number
  at: number
  ord?: number | null
  data?: unknown
  deleted?: boolean
  /** This device's own note, never sent: the version a pull took of the record while this waited for its answer. */
  seen?: number
  /** As Edit's, never sent either. */
  early?: number
}
export type ChangeResult =
  | { opId: string; status: 'ok'; version: number; seq: number }
  | { opId: string; status: 'kept'; record: SyncedRecord }
  | { opId: string; status: 'invalid'; error: string }

type Doc = Record<string, unknown>
export interface Local {
  kind: Kind
  id: string
  data: unknown
  ord: number | null
  h: string
}

export const keyOf = (kind: string, id: string) => kind + ':' + id

/** The server's clock minus this device's, from one sync answer (#92): `now` is the server's clock
    as it answered, `sent` and `got` this device's around the request, so the guess is off by at
    most half the round trip. A conflict goes to the later edit (src/packages/db sync.ts), so a phone
    whose clock is wrong would win or lose it for no reason; its edits are stamped on the server's
    clock instead. Null when the answer has no clock or was too slow to tell much. */
export function clockOffset(now: unknown, sent: number, got: number): number | null {
  if (typeof now !== 'number' || !Number.isFinite(now) || !(got >= sent) || got - sent > 10_000) return null
  return Math.round(now - (sent + got) / 2)
}
const listKinds = new Set<string>(Object.keys(LIST_KINDS))

// Keys sorted, so the hash does not depend on the order the server's JSON comes back in.
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, canonical((v as Doc)[k])])
        )
      : v
// An object the store did not replace is the same object, so its hash is kept.
const hashes = new WeakMap<object, string>()
/** A short hash of a record's data (cyrb53 over its canonical JSON). */
export function hashOf(data: unknown): string {
  if (data && typeof data === 'object') {
    const h = hashes.get(data)
    if (h) return h
  }
  const s = JSON.stringify(canonical(data ?? null))
  let h1 = 0xdeadbeef,
    h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const out = (h2 >>> 0).toString(36) + '.' + (h1 >>> 0).toString(36)
  if (data && typeof data === 'object') hashes.set(data, out)
  return out
}

// The maps the server holds entries of. A newer version of the app may have added one this version
// does not know: taken for a setting, its entries would be missing here and go out as deletions.
const ENTRY = keyOf('map_entry', '')
export function knownMaps(known: Known): Set<string> {
  const out = new Set<string>()
  for (const key of Object.keys(known))
    if (key.startsWith(ENTRY)) out.add(key.slice(ENTRY.length, key.indexOf(':', ENTRY.length)))
  return out
}

/** This copy's records, each list item with the place it should have among those the server knows. */
export function localRecords(S: Doc, known: Known): Map<string, Local> {
  const out = new Map<string, Local>()
  const places = new Map<string, Map<string, number>>()
  for (const [kind, field] of Object.entries(LIST_KINDS)) {
    const list = S[field]
    if (Array.isArray(list) && list.length)
      places.set(
        kind,
        placeList(listIds(list), id => known[keyOf(kind, id)]?.o)
      )
  }
  for (const r of splitProfile(S, knownMaps(known))) {
    const key = keyOf(r.kind, r.id)
    const ord = listKinds.has(r.kind) ? (places.get(r.kind)?.get(r.id) ?? known[key]?.o ?? null) : null
    out.set(key, { kind: r.kind, id: r.id, data: r.data, ord, h: hashOf(r.data) })
  }
  return out
}

export const differs = (l: Local, k: KnownRecord | undefined) =>
  !k || k.h !== l.h || (listKinds.has(l.kind) && k.o !== l.ord)

// When a default was "chosen", or an item was placed anew only because its place was taken: before every real
// edit, so it loses any conflict on the server.
export const DEFAULT_AT = 0
/** A setting this device never had from the server nor sent, still at its default. */
export const isDefault = (l: Local, k: KnownRecord | undefined, defaults: Doc) =>
  !k && l.kind === 'setting' && Object.hasOwn(defaults, l.id) && hashOf(defaults[l.id]) === l.h

/** What is noted of a record's last edit, if this copy still holds it as that edit left it. */
export function editOf(edits: Edits, key: string, l: Local | undefined): Edit | undefined {
  const e = edits[key]
  return e && e.h === (l?.h ?? '') ? e : undefined
}

const splitKey = (key: string) => {
  const at = key.indexOf(':')
  return { kind: key.slice(0, at) as Kind, id: key.slice(at + 1) }
}

/** What this copy holds differently from what the server last confirmed, as changes made when `edits` says, or
    at `at` where it says nothing (`movedAt` when only the place in the list differs: two devices that each added
    an item gave both the same place, and giving one another is no edit); and an edit that put back what `known` has after
    another was sent, for as long as it is noted. */
export function pendingChanges(
  S: Doc,
  known: Known,
  at: number,
  newId: () => string,
  { defaults = {}, edits = {}, movedAt = DEFAULT_AT }: { defaults?: Doc; edits?: Edits; movedAt?: number } = {}
): Change[] {
  const local = localRecords(S, known)
  const out: Change[] = []
  const made = (e: Edit | undefined) => (e ? { at: e.at, ...(e.early ? { early: e.early } : {}) } : { at })
  for (const [key, l] of local) {
    const k = known[key]
    const e = editOf(edits, key, l)
    if (!differs(l, k) && !e) continue
    const when = !e && isDefault(l, k, defaults) ? { at: DEFAULT_AT } : !e && k?.h === l.h ? { at: movedAt } : made(e)
    out.push({ opId: newId(), kind: l.kind, id: l.id, baseVersion: k?.v || 0, ...when, ord: l.ord, data: l.data })
  }
  const gone = (key: string, k: KnownRecord | undefined) =>
    out.push({
      opId: newId(),
      ...splitKey(key),
      baseVersion: k?.v || 0,
      ...made(editOf(edits, key, undefined)),
      deleted: true
    })
  for (const [key, k] of Object.entries(known)) if (!local.has(key) && !k.unread) gone(key, k)
  // Made here, sent, and deleted again before the answer.
  for (const key of Object.keys(edits))
    if (!known[key] && !local.has(key) && editOf(edits, key, undefined)) gone(key, undefined)
  // The unit first: another device that pulls between two batches of a switch then converts its own
  // copy before it meets a record already in the new unit.
  const unit = (c: Change) => (c.kind === 'setting' && (c.id === 'unit' || c.id === 'unitSet') ? 0 : 1)
  return out.sort((a, b) => unit(a) - unit(b))
}

const ordOf = (known: Known) => (kind: Kind, id: string) => known[keyOf(kind, id)]?.o

/** What an entry of `edits` says (`h`) of a record as `c` sent it. */
export const sentHash = (c: Change) => (c.deleted ? '' : hashOf(c.data))

// The answer is older than what a pull took of the record since: a batch sent again gets the first answer it
// got, whatever was written on top. One that is newer counts: that pull was read before the change arrived.
function answeredBefore({ seen }: Change, r: ChangeResult): boolean {
  if (seen === undefined) return false
  return r.status === 'invalid' || (r.status === 'ok' ? r.version : r.record.version) <= seen
}

/** The server's answer to `sent`: `known` moves on, and a record that lost comes into the copy, unless it was
    edited here since (`edits`): that edit is still to be weighed, on the version it was made on. */
export function applyResults(
  S: Doc,
  known: Known,
  sent: Change[],
  results: ChangeResult[],
  edits: Edits = {}
): { S: Doc; known: Known; changed: boolean; edits: Edits } {
  const next: Known = { ...known }
  const left: Edits = { ...edits }
  const patches: RecordPatch[] = []
  // Sent before this copy lost it to a mending: still not here, so still no deletion.
  let here: Map<string, Local> | null = null
  const localOf = (key: string) => (here ??= localRecords(S, known)).get(key)
  const missing = (key: string) => !!known[key]?.unread && !localOf(key)
  sent.forEach((c, i) => {
    const r = results[i]
    if (!r || r.opId !== c.opId) return
    const key = keyOf(c.kind, c.id)
    if (answeredBefore(c, r)) return
    const again = !!edits[key]?.again && !!editOf(edits, key, localOf(key))
    if (r.status === 'kept' && again) return
    // One that differs from what was sent without being a later edit (converted) is still to go.
    if (!again && (r.status === 'kept' || edits[key]?.h === sentHash(c))) delete left[key]
    if (r.status === 'ok' || r.status === 'invalid') {
      // Invalid: the server will never take it, so it is not sent again until it changes.
      if (c.deleted) delete next[key]
      else
        next[key] = {
          v: r.status === 'ok' ? r.version : known[key]?.v || 0,
          h: hashOf(c.data),
          o: c.ord ?? null,
          ...(missing(key) ? { unread: true } : {})
        }
      return
    }
    const rec = r.record
    if (rec.deleted && !c.deleted && c.kind === 'setting' && c.at === DEFAULT_AT) {
      // The store fills the default in again, so taking the deletion would only send it once more.
      next[key] = { v: rec.version, h: hashOf(c.data), o: null }
      return
    }
    if (rec.deleted) {
      delete next[key]
      patches.push({ kind: c.kind, id: c.id, deleted: true })
      return
    }
    if (rec.unread) {
      // Nothing to take over it: what this copy has stays, and goes up again once it is edited.
      next[key] = c.deleted
        ? { v: rec.version, h: hashOf(rec.data), o: rec.ord, unread: true }
        : { v: rec.version, h: hashOf(c.data), o: c.ord ?? null }
      return
    }
    next[key] = { v: rec.version, h: hashOf(rec.data), o: rec.ord }
    patches.push({ kind: c.kind, id: c.id, ord: rec.ord, data: rec.data })
  })
  if (!patches.length) return { S, known: next, changed: false, edits: left }
  return { S: patchProfile(S, patches, ordOf(known)), known: next, changed: true, edits: left }
}

const holds = (r: SyncedRecord, c: Change) => (c.deleted ? r.deleted : !r.deleted && hashOf(c.data) === hashOf(r.data))

// Changed here and not sent yet (an edit, a new record, a deletion): it goes out as it is ...
// unless the server now holds just what this copy does (the same change made on two devices, a
// unit both converted): then there is nothing to send.
// An edit sent and taken back before its answer came (`sent`) looks unchanged here: the server's record is
// then that very edit, and taking it would lose the taking back. What another device wrote on top is taken.
function keepsLocal(
  l: Local | undefined,
  k: KnownRecord | undefined,
  r: SyncedRecord,
  defaults: Doc,
  sent: Change | undefined,
  edited: boolean
): boolean {
  const own = !!sent && !k?.unread && r.version > (k?.v ?? 0) && holds(r, sent)
  const pending = edited || (l ? (differs(l, k) || own) && !isDefault(l, k, defaults) : (!!k && !k.unread) || own)
  return pending && !agrees(l, r)
}

const agrees = (l: Local | undefined, r: SyncedRecord) =>
  !!l && !r.deleted && !differs(l, { v: r.version, h: hashOf(r.data), o: r.ord })

// The server's copy of a record taken: what is known of it, and the change to the profile.
// One that does not read here (`unread`) is only noted, never applied.
function takeRecord(key: string, r: SyncedRecord, l: Local | undefined, next: Known, patches: RecordPatch[]): void {
  if (r.deleted) {
    delete next[key]
    if (l) patches.push({ kind: r.kind, id: r.id, deleted: true })
    return
  }
  if (r.unread) {
    next[key] = l ? { v: r.version, h: l.h, o: l.ord } : { v: r.version, h: hashOf(r.data), o: r.ord, unread: true }
    return
  }
  next[key] = { v: r.version, h: hashOf(r.data), o: r.ord }
  if (!l || l.h !== next[key].h || (listKinds.has(r.kind) && l.ord !== r.ord))
    patches.push({ kind: r.kind, id: r.id, ord: r.ord, data: r.data })
}

/** Records the server had written since this device last asked, taken into the copy. `inflight` is the batch
    sent without an answer yet, and comes back with the version taken of each of its records (`seen`).
    `held` is the `seq` of the first record not taken, for the cursor to stay before. `askedAt`: when the
    records were asked for. */
export function applyPulled(
  S: Doc,
  known: Known,
  records: SyncedRecord[],
  {
    adopt = false,
    defaults = {},
    inflight = null,
    edits = {},
    askedAt = Infinity
  }: { adopt?: boolean; defaults?: Doc; inflight?: Change[] | null; edits?: Edits; askedAt?: number } = {}
): { S: Doc; known: Known; changed: boolean; inflight: Change[] | null; held: number | null; edits: Edits } {
  if (!records.length) return { S, known, changed: false, inflight, held: null, edits }
  const latest = new Map<string, SyncedRecord>()
  for (const r of records) latest.set(keyOf(r.kind, r.id), r)
  const local = localRecords(S, known)
  const next: Known = { ...known }
  const patches: RecordPatch[] = []
  const left: Edits = { ...edits }
  const sent = new Map(inflight?.map(c => [keyOf(c.kind, c.id), c]))
  let held: number | null = null
  for (const [key, r] of latest) {
    const l = local.get(key)
    const c = sent.get(key)
    const e = editOf(edits, key, l)
    if (!adopt && keepsLocal(l, known[key], r, defaults, c, !!e)) held = Math.min(held ?? r.seq, r.seq)
    else {
      takeRecord(key, r, l, next, patches)
      // The server had the same as an edit left here. That edit still counts when something else may have come
      // between: what was sent before it, or what was written there after this was read and before the edit.
      const between = !!e && agrees(l, r) && ((!!e.again && !!c) || e.at > askedAt)
      if (adopt || !between) delete left[key]
      if (c && r.version > (known[key]?.v ?? 0)) sent.set(key, { ...c, seen: r.version })
    }
  }
  const out = { S, known: next, changed: false, inflight: inflight && [...sent.values()], held, edits: left }
  if (!patches.length) return out
  return { ...out, S: patchProfile(S, patches, ordOf(known)), changed: true }
}

/** `known` after this copy went from `before` to `after`, the same profile in the other unit, for a
    switch found among `records`. Converting is not an edit: a record not edited here that the server
    has had written since is the server's to say, in the new unit already, corrected or deleted there
    too. Without this its converted copy would go up as the latest edit and undo that (#322). One the
    server has nothing newer of still goes up converted: it is there in the old unit. */
export function knownAfterConversion(
  before: Doc,
  after: Doc,
  known: Known,
  records: SyncedRecord[],
  edits: Edits = {}
): Known {
  const was = localRecords(before, known)
  const now = localRecords(after, known)
  const next: Known = { ...known }
  for (const r of records) {
    const key = keyOf(r.kind, r.id)
    const k = known[key]
    const l = was.get(key)
    const converted = now.get(key)
    if (k && l && converted && r.version > k.v && !differs(l, k) && !editOf(edits, key, l))
      next[key] = { ...k, h: converted.h }
  }
  return next
}

/** How many records this copy holds differently from the server. */
export const countPending = (S: Doc, known: Known, edits?: Edits) =>
  pendingChanges(S, known, 0, () => '', { edits }).length

/** The server's profile from every record it holds (a pull from cursor 0): the document as the
    records make it, null when it has none, and what this device then agrees with it about. */
export function fromRecords(records: SyncedRecord[]): { S: Doc | null; known: Known } {
  const latest = new Map<string, SyncedRecord>()
  for (const r of records) latest.set(keyOf(r.kind, r.id), r)
  const live = [...latest.values()].filter(r => !r.deleted)
  const known: Known = {}
  for (const r of live)
    known[keyOf(r.kind, r.id)] = { v: r.version, h: hashOf(r.data), o: r.ord, ...(r.unread ? { unread: true } : {}) }
  const read = live.filter(r => !r.unread)
  return {
    S: live.length ? joinProfile(read.map(r => ({ kind: r.kind, id: r.id, ord: r.ord, data: r.data }))) : null,
    known
  }
}

/** What a batch on its way to the server (`inflight`) still holds of the records that mending lost
    something of: the last good edit of them, to put back in the copy. Otherwise a pull would bring
    the server's older one here, and that would then go out over the edit. */
export const sentBeforeMending = (broken: Broken[], inflight: Change[] | null | undefined): Change[] =>
  (inflight ?? []).filter(c => {
    const key = keyOf(c.kind, c.id)
    return !c.deleted && broken.some(b => (b.lost || b.gone) && (b.whole ? key.startsWith(b.key) : key === b.key))
  })

/** The copy with the records of `changes` in it. */
export const patchRecords = (S: Doc, changes: Change[], known: Known): Doc => patchProfile(S, changes, ordOf(known))

/** `known` after this copy was mended on load (lib/saved-data.ts checkProfile; `S` is the copy as it
    is now). Mending is not an edit: it sends nothing, and what was left out is not deleted on the
    server. The caller then pulls from the start, which puts the server's own record in its place.
    An edit not sent yet still goes out when mending lost nothing of the record. When it did, the
    edit cannot be told from the damage, and sending it could cost the server a good copy: the
    server's comes back, and the original stays set aside. `restored`: the keys sentBeforeMending put
    back, which stay edits on their way. */
export function knownAfterMending(
  S: Doc,
  known: Known,
  broken: Broken[],
  inflight?: Change[] | null,
  restored?: Set<string>
): Known {
  const local = localRecords(S, known)
  const next: Known = { ...known }
  for (const b of broken)
    for (const key of b.whole ? Object.keys(known).filter(k => k.startsWith(b.key)) : [b.key]) {
      if (restored?.has(key)) continue
      // On its way to the server for the first time: once taken there, it is not to be missed here.
      const sent = inflight?.find(c => !c.deleted && keyOf(c.kind, c.id) === key)
      const k = known[key] ?? (sent && { v: 0, h: hashOf(sent.data), o: sent.ord ?? null })
      if (!k) continue
      const l = local.get(key)
      if (!l) next[key] = { ...k, unread: true }
      else if (known[key] && (b.lost || b.gone || hashOf(b.data) === k.h)) next[key] = { v: k.v, h: l.h, o: k.o }
    }
  return next
}
/** `known` after a copy was made of the server's with some records left out as unreadable: where it
    has something of its own in their place (a setting's default), that is no edit to send. */
export function knownBesideUnread(S: Doc, known: Known): Known {
  if (!Object.values(known).some(k => k.unread)) return known
  const local = localRecords(S, known)
  return Object.fromEntries(
    Object.entries(known).map(([key, k]) => {
      const l = k.unread ? local.get(key) : undefined
      return [key, l ? { v: k.v, h: l.h, o: k.o } : k]
    })
  )
}
/** `known` for a copy that is to replace the server's: what could not be read goes too. */
export const knownForReplace = (known: Known): Known =>
  Object.fromEntries(Object.entries(known).map(([key, { v, h, o }]) => [key, { v, h, o }]))
