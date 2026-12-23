// What the versions of the app before the one call (up to v0.69.0) knew of the sync, gone over to the two lists of this one (lib/edit-list.ts). They
// kept no list of edits: what was to be sent was what the copy held differently from what the server had confirmed
// (`known`, a hash of each record), with the time of each edit beside it (`edits`), and a batch that had no answer yet
// (`inflight`). It goes with step 9 of #502, once no phone can still have one.
import {
  halvesOf,
  isUnit,
  keyOf,
  onTop,
  recordsIn,
  sameData,
  timesIn,
  type Confirmed,
  type Local,
  type Marks,
  type Times
} from '../../lib/edit-list.ts'
import type { Kind } from '../../lib/profile-records.ts'
import { hashOf } from '../../lib/set-aside.ts'
import { DEF } from './defaults.ts'
import type { Recs } from './types.ts'

type Doc = Record<string, unknown>

interface SentChange {
  kind: Kind
  id: string
  at: number
  data?: unknown
  deleted?: boolean
}
export interface OldRecs {
  owner: string | null
  server: string
  cursor: number
  /** Per record its version, a hash of its data, and its place. */
  known: Record<string, { v: number; h: string; o: number | null; unread?: boolean }>
  /** `h`: the hash of what the edit left, '' for a deletion. One the copy no longer matches says nothing of it. */
  edits?: Record<string, { at: number; h: string }>
  inflight?: SentChange[] | null
  heard?: { start: string; read: number; at: number; sent?: Record<string, number> }
  back?: string[]
}

/** What this device last agreed with the server about each record, as far as it was known then. The time of the last edit
    was not: it can be no later than when this device last had it from the server, and that is what stands here until
    everything has been read once, as a guess. */
export function confirmedThen({ known, heard }: Pick<OldRecs, 'known' | 'heard'>): Record<string, Confirmed> {
  const out: Record<string, Confirmed> = {}
  for (const [key, k] of Object.entries(known)) {
    if (isUnit(key)) continue
    const at = heard?.sent?.[key] ?? heard?.at ?? 0
    out[key] = { ...timesIn({ at, ord: k.o, movedAt: at }), guess: true, ...(k.unread ? { unread: true } : {}) }
  }
  return out
}

/** `S`: the copy it was saved with, just as it was saved; `rows`: its weigh-ins and measurements as they were named then
    (fixed-ids.ts). `changed`: when that was last changed, where some of its edits
    may have no time of their own (`untimed`). `damaged`: whether a list has rows that lost their name, so that what is
    missing in it may not have been deleted. */
export function inTwoLists(
  S: Doc,
  rows: { key: string; data: unknown }[],
  old: OldRecs,
  { changed, untimed, damaged }: { changed: number; untimed: boolean; damaged: (key: string) => boolean }
): Recs {
  const { known, edits = {}, heard } = old
  const marks: Marks = { confirmed: confirmedThen(old), pending: {} }
  const sent = new Map(old.inflight?.map(c => [keyOf(c.kind, c.id), c]))
  const { bodyweight: _, measurements: __, ...rest } = S
  const local = recordsIn(rest, marks)
  for (const { key, data } of rows) {
    const [kind, id] = [key.slice(0, key.indexOf(':')) as Kind, key.slice(key.indexOf(':') + 1)]
    local.set(key, { kind, id, data, ord: null })
  }
  for (const [key, l] of local) {
    const t = editOf(key, l)
    if (t) marks.pending[key] = t
  }
  const gone = new Set([...Object.keys(known), ...Object.keys(edits), ...sent.keys()])
  for (const key of gone) {
    const at = isUnit(key) || local.has(key) ? null : deletedAt(key)
    if (at !== null) marks.pending[key] = { ...timesIn(halvesOf(marks, key)), at, deleted: true }
  }
  return {
    owner: old.owner,
    server: old.server,
    cursor: 0,
    start: heard?.start ?? null,
    read: heard?.read ?? 0,
    unit: unitChosen(S, old),
    ...marks,
    ...(old.back ? { back: { n: 0, all: false } } : {}),
    before: old
  }

  /** When a record this copy has was edited, if that was not confirmed. */
  function editOf(key: string, l: Local): Times | null {
    const [k, e, c] = [known[key], edits[key], sent.get(key)]
    const h = hashOf(l.data)
    const noted = e?.h === h ? e.at : undefined
    const moved = !!k && l.ord !== null && l.ord !== k.o
    const edited = k?.h !== h || noted !== undefined
    if (!edited && !moved) return null
    if (!k && noted === undefined && isDefault(l)) return null
    const time = timeOf(noted, c, h)
    const was = halvesOf({ confirmed: marks.confirmed, pending: {} }, key)
    const at = edited ? time : (was?.at ?? 0)
    if (l.ord === null) return { at }
    return { at, ord: l.ord, movedAt: k && !moved ? (was?.movedAt ?? null) : time }
  }
  /** When a record was last edited: `noted` then, `c` the change of it that has no answer yet, `h` as it is now. Edited again
      since that was sent, it is later than what the server may have by now, or it would lose to its own older one. */
  function timeOf(noted: number | undefined, c: SentChange | undefined, h: string): number {
    if (!c) return noted ?? changed
    const same = !c.deleted && hashOf(c.data) === h
    return same ? Math.max(noted ?? 0, c.at) : onTop(noted ?? changed, c.at)
  }
  /** When a record this copy does not have was deleted here; null when nobody did that. */
  function deletedAt(key: string): number | null {
    const [e, c] = [edits[key], sent.get(key)]
    if (e?.h === '') return c && !c.deleted ? onTop(e.at, c.at) : e.at
    if (c?.deleted) return c.at
    return untimed && known[key] && !known[key].unread && !damaged(key) ? changed : null
  }
}

const isDefault = (l: Local) => l.kind === 'setting' && sameData(l.data, (DEF as Doc)[l.id])

/** A backup or a reset has chosen this unit, and the server had not heard of it. */
function unitChosen(S: Doc, { known, edits, inflight }: OldRecs): Recs['unit'] {
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  const set = S.unitSet as { at?: number; convert?: boolean } | undefined
  const h = hashOf(unit)
  const [k, e] = [known['setting:unit'], edits?.['setting:unit']]
  const sent = inflight?.find(c => keyOf(c.kind, c.id) === 'setting:unit' && c.data === unit)
  if (!k || (k.h === h && e?.h !== h)) return null
  return { unit, convert: set?.convert !== false, at: e?.at ?? sent?.at ?? set?.at ?? 0 }
}
