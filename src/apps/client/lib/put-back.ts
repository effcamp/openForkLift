/* The server was put back to an earlier backup (#502, root docs/design/SYNC.md): it says so when it does not know
   the start this device last heard of, or began anew before what this device has read. What the device knew of
   the server is then about records that are gone, so it reads everything again and compares.

   Records have no edit time of their own here, so each counts as edited when this device last had it from the
   server (`Heard.at`, or `sent` for one it sent since), and an edit that was not sent yet when it was made. The server
   weighs them as it does any conflict: what it lost or has an older version of is written, and what was
   written there after the restore stays. */
import { DEFAULT_AT, editOf, inOldUnit, isDefault, keyOf, latestOf, localRecords } from './record-sync.ts'
import type { Change, ChangeResult, Edit, Edits, Known, SyncedRecord } from './record-sync.ts'

type Doc = Record<string, unknown>

/** What this device last heard of the server. */
export interface Heard {
  /** The server's start, by its name. */
  start: string
  /** The highest `seq` seen of it, in a pull or in the answer to a push. */
  read: number
  /** Up to where this device has pulled everything, also when it asks again from before that. */
  pulled: number
  /** When this device last had everything the server had, on the server's clock. */
  at: number
  /** The same for each record the server answered a push of since then. */
  sent?: Record<string, number>
}

/** What a request says of it. */
export const saysHeard = (h: Heard | undefined) => (h ? { start: h.start, read: h.read } : {})

/** What is heard once a pull has read everything up to `read`, as `now`. A push may have been answered meanwhile. */
export function heardAll(h: Heard | undefined, start: string, read: number, now: number): Heard {
  const sent = Object.fromEntries(Object.entries(h?.sent ?? {}).filter(([, at]) => at > now))
  return {
    start,
    read: Math.max(h?.read ?? 0, read),
    pulled: read,
    at: now,
    ...(Object.keys(sent).length ? { sent } : {})
  }
}

/** The same for a push that was answered at `now`, about these records. */
export function heardOf(h: Heard, start: string, answered: { key: string; seq: number }[], now: number): Heard {
  const sent = { ...h.sent, ...Object.fromEntries(answered.map(({ key }) => [key, now])) }
  return { ...h, start, read: Math.max(h.read, ...answered.map(a => a.seq)), sent }
}

/** What the sync is to know of this copy (`S`) before it takes in `records`, everything a server that was put back
    holds. All of the copy is edited (`edits`), on no version the server has (0), so that every record that
    differs is weighed by its time. `back` names what goes back, as far as it was not still to be sent anyway.

    `putBackTo`: up to where the server's records are as they were. One of those that this device had pulled and is not
    here was deleted; one written later may just as well be new, from another device that was offline or an assistant. */
export function afterPutBack(
  S: Doc,
  { known, edits = {} }: { known: Known; edits?: Edits },
  records: SyncedRecord[],
  { heard, putBackTo, defaults }: { heard: Heard; putBackTo: number; defaults: Doc }
): { known: Known; edits: Edits; back: string[] } {
  const shared = Math.min(putBackTo, heard.pulled)
  const there = latestOf(records)
  const local = localRecords(S, known)
  const next: Edits = {}
  const back: string[] = []
  const note = (key: string, h: string) => {
    const e = editOf(edits, key, { h })
    if (e && e.at !== DEFAULT_AT) next[key] = notedAt(e)
    else {
      next[key] = { at: heard.sent?.[key] ?? heard.at, h }
      back.push(key)
    }
  }
  for (const [key, l] of local) {
    // Never chosen here; or not to be read there, which says nothing of which is the later one.
    if (isDefault(l, known[key], defaults) || (there.get(key)?.unread && !editOf(edits, key, l))) continue
    note(key, l.h)
  }
  for (const [key, r] of there) {
    if (r.deleted || local.has(key)) continue
    const deletedHere = !!editOf(edits, key, undefined)
    if (deletedHere || (r.seq <= shared && !r.unread && !known[key]?.unread)) note(key, '')
  }
  const kept = Object.entries(known).filter(([key]) => local.has(key) || there.get(key)?.deleted === false)
  return { known: Object.fromEntries(kept.map(([key, k]) => [key, { ...k, v: 0 }])), edits: next, back }
}

const notedAt = ({ at, h, early }: Edit): Edit => (early === undefined ? { at, h } : { at, h, early })

/** What of `back` the answer to a push leaves: not what the server had a later version of, or had no need of. One
    refused for its unit goes again. */
export function stillBack(back: string[], sent: Change[], results: ChangeResult[]): string[] {
  const written = (r: ChangeResult | undefined) => !!r && (r.status === 'ok' ? r.version > 0 : inOldUnit(r))
  const not = new Set(sent.filter((_, i) => !written(results[i])).map(c => keyOf(c.kind, c.id)))
  return back.filter(key => !not.has(key))
}
