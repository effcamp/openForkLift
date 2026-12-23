// The sync: one call to the server, sync.exchange, over and over until neither side has anything left to say. What was
// edited here goes in, and what was written since comes back. One runs at a time, so no two answers can cross.
//
// The order in which an answer is taken (take) is that of docs/design/SYNC.md, "What the app does", which says what
// another one would lose. It is done in one go, without an await, and saved once.
import { sendFood } from '../../lib/food-waiting.ts'
import { type ApiError } from '../../lib/api.ts'
import { reloadCfAccess } from '../../lib/cf-access.ts'
import {
  allAgain,
  confirm,
  countWaiting,
  drop,
  isUnit,
  keyOf,
  noteEdits,
  noteUnknown,
  onTop,
  recordsIn,
  sameData,
  timesOf,
  takeRecords,
  timesIn,
  toSend,
  type Edit,
  type TimedRecord,
  type Times
} from '../../lib/edit-list.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { patchProfile, type RecordPatch } from '../../lib/profile-records.ts'
import { AHEAD, askForUnit, exchange, type Answer, type Unit, type UnitSwitch } from '../../lib/sync-transport.ts'
import { confirmed, failed, isNetworkError, reached, setSync } from './connection.ts'
import { MOST, type Ctx } from './context.ts'
import { DEF, asState, clone, freshState } from './defaults.ts'
import { deletedWithDay } from './fixed-ids.ts'
import { inPlaceOf } from './in-unit.ts'
import { editTime, loadRecs, neverSynced, serverNow, timed } from './records.ts'
import { persist } from './saving.ts'
import { excuse } from './save-check.ts'
import { save, saveLater, stopTimer } from './save.ts'
import { currentSession, isCurrent } from './session.ts'
import { LATER, keepLost, readableRecords } from './set-aside.ts'
import { say } from './say.ts'
import type { Recs, Session } from './types.ts'
import { t, tn } from '@forklift/core/i18n'
import type { State } from '@forklift/core/model'
import { refillIfComplete } from '@forklift/core/rotation'
import { convertStateUnit } from '@forklift/core/units'

/** Brings this device and the server in step, as far as the connection goes. The promise covers what is edited until it is
    through, so one who waits for it before signing out knows that the last change is there. Never rejects: `sync` says what
    went wrong, and what was not sent waits. */
export async function syncAll(ctx: Ctx): Promise<void> {
  await syncOrSay(ctx)
}

/** The same, and answers the error that ended it. */
export async function syncOrSay(ctx: Ctx): Promise<unknown> {
  if (!ctx.get().user) return null
  if (ctx.sandbox) {
    ctx.sandbox.owesPush = true
    return null
  }
  stopTimer(ctx.pushTm)
  ctx.pushTm = null
  if (ctx.adoptHold) return null // the sign-in has not decided what this copy is yet (adoptProfile)
  const tok = currentSession(ctx) // before `syncing`: one for an account left behind is not waited on
  if (ctx.syncing) {
    ctx.syncAgain = true
    return ctx.syncing
  }
  ctx.syncing = untilInStep(ctx, tok).finally(() => {
    // A session started since has let go of this one already (newSession).
    if (tok === ctx.syncSession) ctx.syncing = null
  })
  return ctx.syncing
}

async function untilInStep(ctx: Ctx, tok: Session): Promise<unknown> {
  ctx.tooLarge = null
  try {
    // Each answer settles what was sent, so this ends; the cap only stops a bug from asking for ever.
    for (let i = 0; i < 1000; i++) {
      const more = await callOnce(ctx, tok)
      if (more === null) return null
      if (!more) break
    }
    const large = tooLargeStill(ctx)
    if (large) throw large.error
    inStep(ctx)
    return null
  } catch (e) {
    if (isCurrent(ctx, tok)) notThrough(ctx, e)
    return e
  }
}

/** This account or server was left meanwhile, or the tour has put the copy away. */
const isAway = (ctx: Ctx, tok: Session) => !isCurrent(ctx, tok) || !!ctx.sandbox

/** What was too large by itself, while any of it waits. */
const tooLargeStill = (ctx: Ctx) =>
  Object.keys(loadRecs(ctx).pending).some(key => ctx.tooLarge?.keys.has(key)) ? ctx.tooLarge : null

/** One call, and its answer taken in. Whether there is more to ask or to send; null when it came for an account or a server
    this device has left, or for a copy that the tour has put away: that is asked again after it. */
async function callOnce(ctx: Ctx, tok: Session): Promise<boolean | null> {
  const r = loadRecs(ctx)
  // What is edited from here on goes with a call of its own.
  ctx.syncAgain = false
  stopTimer(ctx.pushTm)
  ctx.pushTm = null
  // Nothing was heard of this server yet: all of this copy goes there, as edited by nobody. What the server has wins.
  if (neverSynced(r)) noteUnknown(ctx.get().S, r, DEF)
  const { S } = ctx.get()
  const { edits, lost } = toSend(S, r, ctx.most, ctx.tooLarge?.keys)
  if (lost.length) {
    r.pending = { ...r.pending }
    for (const key of lost) drop(r.pending, key)
    r.cursor = 0
  }
  const { cursor: since, start, read, reset } = r
  const unit = S.unit || 'kg'
  let a: Answer
  const skew = ctx.clockSkew
  try {
    a = await timed(ctx, () => exchange({ unit, since, edits, start, read }))
  } catch (e) {
    if ((e as Partial<ApiError>).status !== 413 || !edits.length || !isCurrent(ctx, tok)) throw e
    if (ctx.sandbox) return null
    // Too much for one request. One that is too large by itself is left out, so that it holds up nothing else.
    if (edits.length > 1) ctx.most = Math.ceil(edits.length / 2)
    else ctx.tooLarge = { keys: new Set([...(ctx.tooLarge?.keys ?? []), ...edits.map(keyIn)]), error: e }
    return true
  }
  if (isAway(ctx, tok)) return null
  if (!Array.isArray(a?.records) || !Array.isArray(a.refused)) throw new Error('The server did not answer the sync.')
  ctx.most = MOST
  ctx.lastCheck = Date.now()
  const before = r.reset
  resetByServer(r, reset, a.now, ctx.clockSkew - skew)
  const more = take(ctx, r, { unit, edits, reset: reset === before ? r.reset : reset }, a)
  return more === 'switch' ? switchAgain(ctx, tok, r) : more
}

/** A reset that was made by a clock that ran ahead: it was as much earlier as that is off. One made since the call was `sent`,
    while the answer was on its way, is rightly later than that, by however long it took. */
function resetByServer(r: Recs, sent: number | undefined, now: number | undefined, off: number) {
  if (r.reset === undefined || now === undefined) return
  if (r.reset !== sent) r.reset += Math.min(0, off)
  else if (r.reset > now) r.reset = Math.min(now, r.reset + off)
}

/** The switch this copy knows of (`r.unit`) made on the server, which has an older one. As callOnce answers. */
async function switchAgain(ctx: Ctx, tok: Session, r: Recs): Promise<true | null> {
  const mine = r.unit
  if (!mine) return true
  // The last switch of the unit is one that the server does not have: it is made again before anything else.
  const { at, putBackTo } = await timed(ctx, () => askForUnit(mine, r))
  if (isAway(ctx, tok)) return null
  // Put back once more, it switched nothing, and says so in the next answer as well.
  if (r.unit) r.unit = { ...r.unit, at: putBackTo === null ? Math.min(at, r.unit.at) : r.unit.at }
  save(ctx)
  return true
}

const keyIn = (e: { kind: string; id: string }) => keyOf(e.kind, e.id)

interface Sent {
  unit: Unit
  edits: Edit[]
  /** The reset that is still to be held against what the server has, as this was sent (Recs.reset). */
  reset: number | undefined
}

/** Takes an answer in, from its start to its end. 'switch': none of it, before the server has made a switch of the unit that
    it does not know of. */
function take(ctx: Ctx, r: Recs, sent: Sent, a: Answer): boolean | 'switch' {
  const then = { confirmed: r.confirmed, pending: r.pending }
  const refused = new Map(a.refused.map(e => [keyIn(e), e.error]))
  // The server is to make a switch first. All of this answer is asked for again after it, so what was sent waits until
  // then as well: confirmed now, one that lost would look like one that was never edited.
  const behind = isBehind(r, a.unit)
  // While the profile is in another unit, nothing was written.
  const weighed = !behind && (!a.unit || a.unit.unit === sent.unit)
  // 1.
  if (weighed) confirm(r, sent.edits, new Set(refused.keys()))
  countBack(r, a.written)
  // 2. Before any record of the answer is taken: those are older than what was lost.
  if (a.putBackTo !== null) sendAllBack(r, weighed ? sent.edits : [])
  const was = ctx.get().S
  let S = was
  // 3.
  if (behind) {
    Object.assign(r, { cursor: 0, start: a.start, read: 0 })
    save(ctx)
    return 'switch'
  }
  // 4.
  if (a.unit) {
    S = followUnit(ctx, r, was, a.unit)
    r.unit = { unit: a.unit.unit, convert: a.unit.convert, at: a.unit.at }
  }
  const switched = S !== was
  // 5.
  const records = readableRecords(ctx, a.records)
  S = goWithDays(wipeOlder(S, r, records), r, records)
  const taken = takeRecords(S, r, records, then)
  S = withSwitch(taken.S, records)
  if (taken.lost.length) keepLost(ctx, taken.lost, LATER)
  // 6.
  const again = refused.size > 0 && takeRefusals(ctx, r, { S, refused, sent, now: a.now ?? serverNow(ctx) })
  const moved = noteRead(r, S, a, sent.reset) // 7
  if (S !== was) {
    excuse(ctx, switched ? null : records.map(x => keyOf(x.kind, x.id)))
    put(ctx, r, S)
  }
  reached(ctx)
  if (S !== was || moved || sent.edits.length || a.putBackTo !== null) save(ctx)
  else saveLater(ctx) // every half minute there is nothing new: not worth a save
  // 8.
  return a.more || waitsStill(ctx, r, sent.edits, !weighed || again || ctx.syncAgain)
}

/** The server does not know of the last switch of the unit there was here. */
const isBehind = (r: Recs, there: UnitSwitch | null) => !!there && !!r.unit && there.at < r.unit.at

/** Everything was reset here (Recs.reset): what the server has from before that is reset as well, by an edit of the time of
    the reset, so that a later one stands wherever it was made. */
function wipeOlder(S: State, r: Recs, records: TimedRecord[]): State {
  const { reset } = r
  if (reset === undefined) return S
  const fresh = recordsIn(inPlaceOf(S, freshState()), r)
  const pending = { ...r.pending }
  const patches: RecordPatch[] = []
  for (const rec of records) {
    const key = keyIn(rec)
    if (rec.deleted || isUnit(key) || rec.at >= reset || (timesOf(r, key)?.at ?? 0) > rec.at) continue
    const l = fresh.get(key)
    if (l && sameData(l.data, rec.data)) continue
    pending[key] = { ...timesIn(rec as Times), at: onTop(reset, rec.at), ...(l ? {} : { deleted: true as const }) }
    patches.push({ kind: rec.kind, id: rec.id, data: l?.data ?? null, deleted: !l })
  }
  r.pending = pending
  return patches.length ? asState(patchProfile(S, patches)) : S
}

/** What was in a day of weigh-ins that was deleted here while a day was one record: it goes now that the server says which
    readings those were (fixed-ids.ts). */
function goWithDays(S: State, r: Recs, records: TimedRecord[]): State {
  if (!r.days) return S
  const here = recordsIn(S, r)
  const gone = records.flatMap(rec => {
    const t = rec.deleted || here.has(keyIn(rec)) || r.pending[keyIn(rec)] ? null : deletedWithDay(r.days, rec)
    return t ? [[keyIn(rec), { ...t, at: onTop(t.at, rec.at) }] as const] : []
  })
  if (gone.length) r.pending = { ...r.pending, ...Object.fromEntries(gone) }
  return S
}

/** Whether something waits that is worth another call at once: what was not in this one, or, `anew`, anything. */
function waitsStill(ctx: Ctx, r: Recs, sent: Edit[], anew: boolean): boolean {
  const asked = new Set(sent.map(keyIn))
  const waits = Object.keys(r.pending).filter(key => !ctx.tooLarge?.keys.has(key))
  return anew ? waits.length > 0 : waits.some(key => !asked.has(key))
}

/** So many more records are there again since the server was put back. `all`: no more can come. */
function countBack(r: Recs, n: number, all = false) {
  if (r.back && !r.back.all) r.back = { n: r.back.n + n, all }
}

/** The server was put back to a backup. `sent`: what it has from this very call. */
function sendAllBack(r: Recs, sent: Edit[]) {
  const here = sent.map(keyIn).filter(key => !r.pending[key])
  allAgain(r)
  for (const key of here) drop(r.pending, key)
  r.back = { n: r.back ? here.length : 0, all: false } // some were on their way back already
}

/** Up to where the server was read. Whether that moved. `reset`: the one that the reading began with. */
function noteRead(r: Recs, S: State, { cursor, start, read, more }: Answer, reset?: number): boolean {
  const moved = r.cursor !== cursor || r.start !== start || r.read !== read
  Object.assign(r, { cursor, start, read })
  if (more) return moved
  delete r.before
  delete r.days
  if (r.reset === reset) delete r.reset
  dropGuesses(r, S)
  // What the server has as well waits no longer.
  countBack(r, Object.keys(r.pending).length, true)
  return moved
}

/** Everything was read, so what an earlier version thought the server had, and it did not tell of, it has not. What of that
    is in this copy goes there. */
function dropGuesses(r: Recs, S: State) {
  const known = Object.entries(r.confirmed).filter(([, c]) => !c.guess)
  if (known.length === Object.keys(r.confirmed).length) return
  r.confirmed = Object.fromEntries(known)
  noteUnknown(S, r, DEF)
}

/** The copy as the last switch of the unit leaves it, the very same one when it has been through that. */
function followUnit(ctx: Ctx, r: Recs, was: State, unit: UnitSwitch): State {
  if (unit.unit !== (was.unit || 'kg')) return inUnit(ctx, r, was, unit)
  // An app from before the one call writes how it switched after the unit itself. Heard of in between, it seemed to convert.
  if (unit.at !== r.unit?.at || !r.unit.convert || unit.convert) return was
  return { ...convertStateUnit(was, was.unit === 'lb' ? 'kg' : 'lb'), unit: was.unit }
}

/** The copy gone over to the unit of the profile, the running workout with it. Converted is not edited: every time stays. */
function inUnit(ctx: Ctx, r: Recs, S: State, { unit, convert }: UnitSwitch): State {
  const next = convert ? convertStateUnit(S, unit) : { ...S, unit }
  if (!convert) return next
  // One that waits and is not there any more, as a bar that is now the usual one, is deleted by it.
  const [had, has] = [recordsIn(S, r), recordsIn(next, r)]
  const pending: Record<string, Times> = { ...r.pending }
  for (const [key, e] of Object.entries(pending))
    if (had.has(key) && !has.has(key)) pending[key] = { ...e, deleted: true }
  r.pending = pending
  return next
}

// How the profile was switched, as the server's record says it: a copy kept in another unit is converted by it (in-unit.ts).
function withSwitch(S: State, records: Answer['records']): State {
  const set = records.find(x => x.kind === 'setting' && x.id === 'unitSet')
  return set && !set.deleted ? { ...S, unitSet: set.data as State['unitSet'] } : S
}

/** The copy an answer left, in place. A pass of this app's rotation that the records left complete (each device finished a
    session of it) starts its next pass here, as the finish that completed it would have (core/rotation.ts), and that is an
    edit like any other. */
function put(ctx: Ctx, r: Recs, S: State) {
  const next = asState({ ...clone(DEF), ...S })
  const before = { ...next, queue: next.queue && clone(next.queue), rotation: next.rotation && clone(next.rotation) }
  const refill = refillIfComplete(next)
  persist(ctx, next, false, refill, false)
  if (refill) noteEdits(before, next, r, editTime(ctx, r))
}

/** What the server did not weigh. By a clock that runs ahead: that edit gets the time it can have, and goes again. Any other
    would be refused every time: it waits no longer, and is kept aside. */
function takeRefusals(
  ctx: Ctx,
  r: Recs,
  { S, refused, sent, now }: { S: State; refused: ReadonlyMap<string, string>; sent: Sent; now: number }
): boolean {
  const pending = { ...r.pending }
  const sentAt = new Map(sent.edits.map(e => [keyIn(e), e.at]))
  const here = recordsIn(S, r)
  let again = false
  for (const [key, error] of refused) {
    const e = pending[key]
    if (!e) continue
    if (error !== AHEAD) {
      if (e.at !== sentAt.get(key)) continue // edited since: that one is still to be weighed
      drop(pending, key)
      r.confirmed = { [key]: timesIn(e), ...r.confirmed } // or it would be new here, and go again on the next start
      const lost = here.get(key)
      keepLost(ctx, lost ? [{ key, data: lost.data }] : [], error)
      continue
    }
    pending[key] = inTime(e, r.confirmed[key], now)
    // The server does not know the version this was made on: one from before it was put back, by a clock ahead.
    if (pending[key].at < (r.confirmed[key]?.at ?? 0)) r.confirmed = without(r.confirmed, key)
    again = true
  }
  r.pending = pending
  return again
}

const without = <T>(map: Record<string, T>, key: string): Record<string, T> => {
  const next = { ...map }
  drop(next, key)
  return next
}

/** The times of an edit that the server refused as ahead of its clock: now, or right after the version it was made on where
    that is ahead as well. The server takes that if it has that version, so where this was it already, it has not. */
function inTime(e: Times, was: Times | undefined, now: number): Times {
  const one = (at: number, before: number | null | undefined) => {
    const next = onTop(now, before)
    return at <= now ? at : next < at ? next : now
  }
  return { ...e, at: one(e.at, was?.at), ...(e.movedAt ? { movedAt: one(e.movedAt, was?.movedAt) } : {}) }
}

// ---------------------------------------------------------------- what is said of it

// Everything the server lost is there again: said once, also when the app was closed in between. What was edited here before
// it was noticed went with the call that noticed it, and is not in the number.
function tellPutBack(ctx: Ctx, r: Recs) {
  if (!r.back) return
  const { n } = r.back
  delete r.back
  save(ctx)
  const told = MOBILE
    ? n
      ? tn(
          'Your server was put back to an earlier copy. This phone sent back {0} change.',
          'Your server was put back to an earlier copy. This phone sent back {0} changes.',
          n
        )
      : t('Your server was put back to an earlier copy. This phone had nothing to send back.')
    : n
      ? tn(
          'Your server was put back to an earlier copy. This browser sent back {0} change.',
          'Your server was put back to an earlier copy. This browser sent back {0} changes.',
          n
        )
      : t('Your server was put back to an earlier copy. This browser had nothing to send back.')
  say(told, { ms: 8000 })
}

function inStep(ctx: Ctx) {
  const r = loadRecs(ctx)
  if (Object.keys(r.pending).length) return // edited since: that goes after its own wait
  tellPutBack(ctx, r)
  ctx.toldTooLarge = false
  confirmed(ctx)
  if (!ctx.offlineChanges) return
  ctx.offlineChanges = false
  say(t('Back online and synced with the server.'))
}

function notThrough(ctx: Ctx, e: unknown) {
  const owed = countWaiting(loadRecs(ctx)) > 0
  if (owed && isNetworkError(e)) ctx.offlineChanges = true
  failed(ctx, e, owed ? { pending: true } : {})
  if ((e as Partial<ApiError>).status !== 413 || ctx.toldTooLarge) return
  ctx.toldTooLarge = true
  say(t('Sync failed: the server refused the upload as too large. Your changes have not reached the server.'))
}

// "Sync now": the answer is the `sync` every screen reads, status 'ok' when the two agree.
export async function syncNow(ctx: Ctx) {
  if (MOBILE) await reloadCfAccess().catch(() => false) // #1529: Try again reads the Access token again first
  if (!ctx.get().user) {
    setSync(ctx, {})
    return ctx.get().sync
  }
  // Held for a sign-in's question: "Sync now" is asking it (again), and the sync follows.
  if (ctx.adoptHold) {
    await ctx.get().resumeAdoption()
    if (ctx.adoptHold) return ctx.get().sync
  }
  // One under way may have asked before what this is about.
  while (ctx.syncing) await ctx.syncing
  await ctx.get().pullState()
  if (!ctx.get().sync.lastError) await sendFood()
  return ctx.get().sync
}
