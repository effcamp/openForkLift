// Where the copy on this device stands with the server (Recs): the lists of lib/edit-list.ts, kept in step with every
// change of the copy.
import {
  allAgain,
  countWaiting,
  deletion,
  isUnit,
  keyOf,
  noteEdits,
  onTop,
  recordsIn,
  timesIn,
  timesOf,
  type Confirmed,
  type TimedRecord
} from '../../lib/edit-list.ts'
import type { Deleted } from '../../lib/health-connect.ts'
import { joinProfile } from '../../lib/profile-records.ts'
import { clockOffset, exchange, type UnitSwitch } from '../../lib/sync-transport.ts'
import { type Ctx } from './context.ts'
import { DEF, asState, clone } from './defaults.ts'
import { excuse } from './save-check.ts'
import { save, saveLater } from './save.ts'
import { isCurrent, serverBase } from './session.ts'
import { readableRecords } from './set-aside.ts'
import { type Recs, type ServerDoc, type Session } from './types.ts'
import { sanitizeAccent } from '@forklift/core/accent'
import { type State } from '@forklift/core/model'
import { inUnitOf } from '@forklift/core/units'

export function serverNow(ctx: Pick<Ctx, 'clockSkew'>) {
  return Date.now() + ctx.clockSkew
}

/** The time of an edit of now. One made after a reset is later than that, also by a clock that was put back since. */
export const editTime = (ctx: Pick<Ctx, 'clockSkew'>, r: Partial<Recs>) => onTop(serverNow(ctx), r.reset)

// One call of the sync (lib/sync-transport.ts), and the server's clock read off its answer.
export async function timed<T extends { now?: unknown }>(ctx: Ctx, call: () => Promise<T>): Promise<T> {
  const sent = Date.now()
  const res = await call()
  const off = clockOffset(res?.now, sent, Date.now(), ctx.clockSkew)
  if (off !== null && off !== ctx.clockSkew) {
    // A clock that was set: the next start goes by it, also without a connection.
    const wasSet = Math.abs(off - ctx.clockSkew) > 10_000
    ctx.clockSkew = off
    if (wasSet) save(ctx)
    else saveLater(ctx)
  }
  return res
}

/** Nothing was ever heard of the server. */
export const neverSynced = (r: Recs) => !r.cursor && !Object.keys(r.confirmed).length

/** Where the copy stands with the account that is signed in, on this server. A phone that lost which server it is paired
    with goes by the last one. */
export function loadRecs(ctx: Ctx): Recs {
  const owner = ctx.get().user?.id || null
  const server = serverBase(ctx)
  const none: Recs = {
    owner,
    server: server ?? '',
    cursor: 0,
    start: null,
    read: 0,
    unit: null,
    confirmed: {},
    pending: {}
  }
  // What is known of the copy of an account whose session ended is kept for when it signs in again.
  if (!owner) return none
  const r = ctx.recs
  if (r?.owner === owner && (server === null || r.server === server)) return r
  return (ctx.recs = none)
}

/** The same of an account whose copy this still is, signed in or not; null when it never synced. */
export function recsOf(ctx: Ctx, uid: string): Recs | null {
  const server = serverBase(ctx)
  const r = ctx.recs
  if (!r || r.owner !== uid || !(server === null || r.server === server)) return null
  return neverSynced(r) ? null : r
}

/** The lists of a copy whose server is at another address now. It may be a copy of that server as well, put back from a backup:
    all of it is read again, and all this device has is weighed by its time, as after a server was put back. */
export function atAddress(r: Recs, server: string): Recs {
  if (r.server === server) return r
  const { before: _, ...rest } = r
  const next: Recs = { ...rest, server, cursor: 0, start: null, read: 0 }
  allAgain(next, { sure: false })
  return next
}

/** Whether the copy here is this account's own. While a sign-in's question is open it is not, and what the sync has
    read of the account by then says nothing of it. */
export function isOwnCopy(ctx: Ctx, uid: string): boolean {
  const m = ctx.device.adopt
  return m?.uid === uid ? m.rejoined : !ctx.adoptHold
}

/** Where what is edited in the copy here is noted, also once the session of its account has ended. Null for a guest's, and
    for one whose sign-in is not decided yet. */
export function listsOf(ctx: Ctx): Recs | null {
  if (ctx.sandbox) return null
  const uid = ctx.get().user?.id ?? ctx.device.owner
  if (!uid || !isOwnCopy(ctx, uid)) return null
  return ctx.get().user ? loadRecs(ctx) : recsOf(ctx, uid)
}

/** The copy went from `prev` to `S` by a change made here: what that edited waits in `r` from here on. In another unit, it
    was switched while its session had ended: the server is told of that as of a switch it does not know of, and converts
    what it has (exchange.ts). So only what differs apart from that was edited. */
export function noteEditsOf(ctx: Ctx, r: Recs, prev: State, S: State) {
  const unit = S.unit || 'kg'
  if (unit !== (prev.unit || 'kg')) {
    excuse(ctx, null) // converted is not edited
    r.unit = { unit, convert: S.unitSet?.convert !== false, at: onTop(S.unitSet?.at || serverNow(ctx), r.unit?.at) }
  }
  noteEdits(inUnitOf(prev, S), S, r, editTime(ctx, r))
}

/** A copy made of the server's profile (`doc`) in the place of the one here: what it holds differently was edited now, and
    what it lacks was deleted. `put` puts it there, in one go with this. */
export function standOn(ctx: Ctx, doc: ServerDoc, put: () => void, pending: Recs['pending'] = {}) {
  const r = loadRecs(ctx)
  Object.assign(r, doc.at, { pending })
  delete r.before
  delete r.days
  // Everything was reset while the sign-in was not decided: all is read again, for what that is to take.
  if (r.reset) r.cursor = 0
  excuse(ctx, null)
  put()
  noteEditsOf(ctx, r, asState(sanitizeAccent(Object.assign(clone(DEF), doc.state))), ctx.get().S)
  save(ctx)
}

/** After a reset, or a backup in place of everything: what the server has and this app could not read is deleted as well, or
    it would be back once an update can. */
export function dropUnread(ctx: Ctx) {
  const r = listsOf(ctx)
  if (!r) return
  const here = recordsIn(ctx.get().S, r)
  const unread = Object.keys(r.confirmed).filter(key => r.confirmed[key]?.unread && !r.pending[key] && !here.has(key))
  if (!unread.length) return
  const now = editTime(ctx, r)
  r.pending = { ...r.pending, ...Object.fromEntries(unread.map(key => [key, deletion(r, key, now)])) }
  save(ctx)
}

/** The workouts and the weigh-ins that were deleted, here or on another device, for Health Connect. */
export function deletedOf(ctx: Ctx): Deleted {
  const out: Deleted = { workouts: {}, weighIns: {}, bodyweight: {} }
  const r = listsOf(ctx)
  if (!r) return out
  for (const key of Object.keys({ ...r.confirmed, ...r.pending })) {
    const t = timesOf(r, key)
    if (!t?.deleted) continue
    const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
    if (kind === 'workout') out.workouts[id] = t.at
    if (kind === 'weigh_in') out.weighIns[id] = t.at
  }
  // Until the server has told which readings those days had.
  for (const { d, at } of Object.values(r.days ?? {})) out.bodyweight[d] = Math.max(at, out.bodyweight[d] ?? 0)
  return out
}

/** How many records of this copy the server is still to get. */
export const waiting = (ctx: Ctx) => (ctx.recs ? countWaiting(ctx.recs) : 0)

const byKey = (records: TimedRecord[]) => new Map(records.map(r => [keyOf(r.kind, r.id), r]))

/** What is confirmed once these records are read. */
export function confirmedBy(records: TimedRecord[]): Record<string, Confirmed> {
  const read = records.filter(r => !isUnit(keyOf(r.kind, r.id)))
  return Object.fromEntries(
    read.map(r => [
      keyOf(r.kind, r.id),
      { ...timesIn({ ...r, deleted: r.deleted || undefined }), ...(r.unread ? { unread: true as const } : {}) }
    ])
  )
}

/** The server's whole profile, from every record it holds. Null when the answer came for an account or a server this
    device has left. */
export async function serverDoc(ctx: Ctx, tok: Session): Promise<ServerDoc | null> {
  const all = new Map<string, TimedRecord>()
  const at = { cursor: 0, start: null as string | null, read: 0, unit: null as UnitSwitch | null }
  for (;;) {
    const { cursor: since, start, read } = at
    const unit = ctx.get().S.unit || 'kg'
    const a = await timed(ctx, () => exchange({ unit, since, edits: [], start, read }))
    if (!isCurrent(ctx, tok)) return null
    if (a.putBackTo !== null) all.clear() // its records start from the first one again
    for (const [key, r] of byKey(a.records)) all.set(key, r)
    Object.assign(at, { cursor: a.cursor, start: a.start, read: a.read, unit: a.unit })
    if (!a.more) break
  }
  const records = readableRecords(ctx, [...all.values()])
  const live = records.filter(r => !r.deleted)
  const state = live.length ? joinProfile(live.filter(r => !r.unread)) : null
  if (state && at.unit) state.unit = at.unit.unit
  return { state, at: { ...at, confirmed: confirmedBy(records) } }
}
