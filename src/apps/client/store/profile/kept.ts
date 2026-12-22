import { pendingRefCount } from '../../lib/media-owed.ts'
import { inNewDays, recsInNewDays } from '../../lib/new-days.ts'
import { readSave } from '../../lib/save-file.ts'
import { listSetAside } from '../../lib/set-aside.ts'
import { failed } from './connection.ts'
import { type Ctx } from './context.ts'
import { DEF, asState, clone, hasData } from './defaults.ts'
import { mended } from './loading.ts'
import { carryActive } from './merging.ts'
import { oldMedia } from './move.ts'
import { inUnitWith, withOwnEdits } from './own-edits.ts'
import { owesOwn } from './owed.ts'
import { loadRecs, putRecs, recsOf, serverLost, timedEdits } from './records.ts'
import { save, saveNow } from './save.ts'
import { persist } from './saving.ts'
import { currentSession, isCurrent, serverBase } from './session.ts'
import { checked } from './set-aside.ts'
import { recsShape } from './shapes.ts'
import {
  type LeaveResult,
  type Recs,
  type Save,
  type Session,
  type Stash,
  type Stashes,
  type Unsynced
} from './types.ts'
import { t } from '@forklift/core/i18n'
import { sanitizeAccent } from '@forklift/core/accent'
import { keptHashes } from '@forklift/core/media-refs'
import { type State } from '@forklift/core/model'
import { mergeStates } from '@forklift/core/sync-merge'
import * as z from 'zod/mini'

/* The changes a forced sign-out or disconnect keeps, so that no change is ever lost silently.
   Keyed by server and account — '' for the server of a phone whose pairing was lost with its
   address — in the save (Device.stashes), beside the copy the sign-out empties. */
export function stashKey(server: string | null | undefined, uid: string) {
  return (server || '') + '|' + uid
}

function putStashes(ctx: Ctx, stashes: Stashes) {
  ctx.device = { ...ctx.device, stashes }
  ctx.set({ keptRev: ctx.get().keptRev + 1 })
  save(ctx)
}

function dropStashes(ctx: Ctx, keys: string[]) {
  putStashes(ctx, Object.fromEntries(Object.entries(ctx.device.stashes).filter(([key]) => !keys.includes(key))))
}

// A different account signing in on a copy whose session ended without a sign-out (it expired,
// was revoked, the server no longer knows the account) — or on a live one that still owes it or
// runs a workout: the copy goes, as it always has — it
// must not be pushed into the new account — but it is kept aside first, the way a forced
// sign-out keeps what it owed, for when that account comes back. Not only what it owed: a copy
// in step with a server that has since lost the account (rebuilt, the account deleted, the data
// directory gone) is the last one there is, and a workout running here never reached any server.
// A proper sign-out clears the owner first, so a shared device keeps nothing after one. Saved in
// one go with the empty copy setUser puts in its place. Kept changes can be saved as a backup file
// from Settings (keptState), to import into another profile.
//
// `own`: isOwnCopy, as it was before this sign-in.
export function keepForPrevious(ctx: Ctx, uid: string, { wasHeld, own }: { wasHeld: boolean; own: boolean }) {
  const S = ctx.get().S
  // Still signed in: an account switch on a live session.
  const live = ctx.get().user?.id === uid
  // A copy still held for that account's sign-in question (an adoption another sign-in cut
  // short) is kept too, marked like stashOwed marks one, to be asked about again.
  const held = live && wasHeld && hasData(S)
  if (!worthKeeping(ctx, live && !held)) return
  const server = serverBase(ctx)
  const key = stashKey(server, uid)
  const before = ctx.device.stashes[key]
  const copy = withKept(ctx, { state: S, sync: own ? syncOf(ctx, uid) : null }, before)
  const entry = stashEntry(server, uid, nameOf(ctx, uid), copy, held || before?.adopt)
  putStashes(ctx, { ...ctx.device.stashes, [key]: entry })
}

// Whether the copy here holds anything to keep for its account. With `onServer` (it is still signed
// in) its server has the copy, so only what it owes and a running workout are kept.
function worthKeeping(ctx: Ctx, onServer: boolean) {
  const S = ctx.get().S
  if (S.active || pendingRefCount(S)) return true
  return hasData(S) && (!onServer || owesOwn(ctx))
}

// The name comes from beside the owner when the account is no longer signed in here (its
// session ended), so the screens say whose changes these are rather than an id.
function nameOf(ctx: Ctx, uid: string) {
  const user = ctx.get().user
  const name = user?.id === uid ? user.name : ''
  return name || ctx.device.ownerName // '': the id then
}

/** A copy, and where it stood with the server; `sync` null when that is not known. */
interface Copy {
  state: State
  sync: Recs | null
}

/** Whether the copy here is this account's own. While a sign-in's question is open it is not, and what the sync has
    read of the account by then says nothing of it: everything the account has would count as deleted. */
export function isOwnCopy(ctx: Ctx, uid: string): boolean {
  const m = ctx.device.adopt
  return m?.uid === uid ? m.rejoined : !ctx.adoptHold
}

/** Where this copy stands with the server, every edit that was not sent with its time. */
function syncOf(ctx: Ctx, uid: string): Recs | null {
  const r = recsOf(ctx, uid)
  return r && { ...r, edits: timedEdits(ctx, r, ctx.get().S) }
}

/** A kept copy as this version of the app can read it, its check-ins in today's form. */
function readKept(ctx: Ctx, e: Stash): Copy {
  const { state, sync } = mendKept(ctx, e)
  return { state: inNewDays(state), sync: sync && recsInNewDays(state, sync) }
}

function mendKept(ctx: Ctx, e: Stash): Copy {
  const { state, broken } = checked(ctx, e.state, 'kept')
  const S = asState(sanitizeAccent(Object.assign(clone(DEF), state)))
  if (!e.sync || !z.safeParse(recsShape, e.sync).success) return { state: S, sync: null }
  const read = mended(S, e.sync, broken)
  return { state: read.S, sync: read.sync }
}

/** The server is still the one a kept copy stood with (`then`), going by what it says by now: not made anew, nor put
    back from a backup. */
function goesOn(now: Recs, then: Recs): boolean {
  if (!Object.keys(now.known).length || now.cursor < then.cursor) return false
  return !Object.entries(then.known).some(([key, k]) => (now.known[key]?.v ?? k.v) < k.v)
}

/** Whether a kept copy can go on from where it stood, for this account on the server it is signed in to. For one that
    does not say which start of the server it had heard of (from an older version): also what is missing there has to
    be known as deleted. */
async function sameServer(ctx: Ctx, tok: Session, now: Recs, then: Recs): Promise<boolean> {
  if (then.owner !== now.owner || then.server !== now.server) return false
  // It says so itself when it was put back since what the copy heard: the pull that follows sees to it.
  if (then.heard) return true
  if (!goesOn(now, then)) return false
  return !(await serverLost(ctx, tok, now.known, then.known))
}

// This copy joined with the one already kept for its account. Each running workout goes in the kept
// copy's unit (carryActive), never a kg session under lb.
function withKept(ctx: Ctx, copy: Copy, before: Stash | undefined): Copy {
  if (!before) return { state: clone(copy.state), sync: copy.sync }
  const prev = readKept(ctx, before)
  const { state, sync } = joinKept(ctx, copy, prev)
  state.active = carryActive(copy.state, state) ?? carryActive(prev.state, state)
  return { state, sync }
}

function joinKept(ctx: Ctx, { state: S, sync }: Copy, prev: Copy): Copy {
  if (!prev.sync) return { state: mergeStates(S, prev.state), sync: null }
  if (!sync) {
    // What was logged here since is not the account's yet: added to its copy, which is the one that synced.
    const state = asState(Object.assign(clone(DEF), mergeStates(prev.state, S, { prefer: 'a' })))
    return { state, sync: { ...prev.sync, edits: timedEdits(ctx, prev.sync, state) } }
  }
  if (!goesOn(sync, prev.sync)) return { state: mergeStates(S, prev.state), sync: null }
  const { S: state, known, edits } = withOwnEdits(prev.state, prev.sync, clone(S), sync)
  return { state, sync: { ...sync, known, edits, cursor: Math.min(sync.cursor, prev.sync.cursor) } }
}

// `adopt`: kept while a sign-in's question was open. A copy that was never this account's, added back
// like an answered "Add them" (applyStash), the account's settings and history first.
function stashEntry(server: string | null, uid: string, name: string, copy: Copy, adopt?: boolean): Stash {
  const { state, sync } = copy
  const more = { ...(adopt ? { adopt: true } : {}), ...(sync ? { sync } : {}) }
  return { server: server || null, uid, name, at: Date.now(), state, ...more }
}

// What a sign-out or disconnect answers when something is owed: how many changes, and how many
// photos or videos, when there are any.
export function owedResult(left: Unsynced, extra: Partial<LeaveResult> = {}): LeaveResult {
  return {
    owed: true,
    count: left.count,
    ...(left.media ? { media: left.media } : {}),
    ...extra
  }
}

/** What is kept here once all of this copy is as well. */
export function withCopy(ctx: Ctx): Stashes {
  const user = ctx.get().user
  const all = ctx.device.stashes
  if (!user) return all
  const server = serverBase(ctx)
  const key = stashKey(server, user.id)
  const before = all[key]
  const sync = isOwnCopy(ctx, user.id) ? syncOf(ctx, user.id) : null
  const copy = withKept(ctx, { state: ctx.get().S, sync }, before)
  return { ...all, [key]: stashEntry(server, user.id, user.name || '', copy, ctx.adoptHold || before?.adopt) }
}

// A workout running here is never on the server (a push leaves `active` out), so a sign-out
// with nothing owed used to wipe it. It is kept aside the way owed changes are, on its own:
// the rest of the copy is the server's already, and a shared device keeps no more of the
// account than it has to. It comes back on the next sign-in here as this account (applyStash).
export function withActive(ctx: Ctx): Stashes {
  const user = ctx.get().user
  const a = ctx.get().S.active
  const all = ctx.device.stashes
  if (!user || !a) return all
  const server = serverBase(ctx)
  const key = stashKey(server, user.id)
  const prev = all[key]
  const state = prev
    ? clone(prev.state)
    : asState(Object.assign(clone(DEF), { _ts: 0, unit: ctx.get().S.unit || 'kg' }))
  state.active = clone(carryActive(ctx.get().S, state))
  return {
    ...all,
    [key]: stashEntry(server, user.id, user.name || '', { state, sync: prev?.sync ?? null }, prev?.adopt)
  }
}

// Back on the server and account a forced sign-out or disconnect left: the kept copy goes on from where it stood,
// as one that was only offline (goOn), so what was not sent goes out and nothing else of it. The stash goes in the
// same save that has it in this copy.
export async function applyStash(ctx: Ctx) {
  const user = ctx.get().user
  if (!user || ctx.sandbox || ctx.adoptHold) return
  const tok = currentSession(ctx)
  const all = ctx.device.stashes
  const exact = stashKey(serverBase(ctx), user.id)
  const keys = Object.keys(all).filter(k => k === exact || (all[k]?.uid === user.id && !all[k]?.server))
  if (!keys.length) return
  const now = { ...loadRecs(ctx) }
  const whole: Kept[] = []
  for (const key of keys) {
    const e = all[key]
    if (!e) continue
    const { state, sync } = readKept(ctx, e)
    let same: boolean
    try {
      // As it was kept, before anything of it was mended: that sets the cursor back.
      same = !!sync && !!e.sync && (await sameServer(ctx, tok, now, e.sync))
    } catch (err) {
      if (isCurrent(ctx, tok)) failed(ctx, err)
      return // the stash stays for the next start
    }
    // Another account since, or it was thrown away in Settings, or added back already.
    if (!isCurrent(ctx, tok)) return
    if (ctx.device.stashes[key] !== e) continue
    if (!same || !sync) whole.push({ key, state, sync, adopt: e.adopt })
    else if (!(await goOn(ctx, tok, { key, kept: e, state, sync }))) return
  }
  if (whole.length) await mergeWhole(ctx, whole)
}

interface Kept extends Copy {
  key: string
  adopt?: boolean
}

// The kept copy in place of the one here, with where it stood with the server (#451), as if this device had only been
// offline: the pull brings what was changed elsewhere since, and the edits go out with their own times, for the
// server to weigh. What this copy holds that was not sent either goes along. False when it was not done, because
// this account was left meanwhile (or the tour shows a copy of its own).
async function goOn(
  ctx: Ctx,
  tok: Session,
  { key, kept, state, sync }: Kept & { kept: Stash; sync: Recs }
): Promise<boolean> {
  // One on its way would land in another copy than it was asked for, and move the cursor past what this one lacks.
  while (ctx.pulling || ctx.pushing) await (ctx.pulling ?? ctx.pushing)
  if (!isCurrent(ctx, tok) || ctx.sandbox) return false
  if (ctx.device.stashes[key] !== kept) return true // added back meanwhile
  const here = ctx.get().S
  const own = loadRecs(ctx)
  const { S, known, edits } = withOwnEdits(here, { ...own, edits: timedEdits(ctx, own, here) }, state, sync)
  S.active = carryActive(inUnitWith(here, S), S) ?? carryActive(inUnitWith(state, S), S)
  S._ts = Math.max(Number(here._ts) || 0, Number(state._ts) || 0)
  persist(ctx, S, false, false)
  // Read whole once, whatever this device had read before.
  putRecs(own, { ...sync, known, edits, cursor: 0 })
  dropStashes(ctx, [key])
  await ctx.get().pullState()
  return isCurrent(ctx, tok)
}

// Kept copies that do not say what was not sent (kept by an older version of the app, or before the account's own
// copy was there), or whose server has lost what it had since: merged in whole like a conflict
// (core/sync-merge.ts) and pushed.
async function mergeWhole(ctx: Ctx, kept: Kept[]) {
  const S = ctx.get().S
  let merged = S
  for (const k of kept) merged = k.adopt ? mergeStates(merged, k.state, { prefer: 'a' }) : mergeStates(merged, k.state)
  merged = asState(Object.assign(clone(DEF), merged))
  // A kept running workout comes back in the unit of the copy it joins: the account may have
  // switched to lb (converting every weight) since it was kept in kg.
  merged.active = S.active || kept.map(k => carryActive(k.state, merged)).find(Boolean) || null
  persist(ctx, merged, false)
  dropStashes(
    ctx,
    kept.map(k => k.key)
  )
  await ctx.get().pushState()
}

// "Keep profile as is": what this device held before the sign-in leaves the screen, but not the
// device. It is kept aside like a kept change (its own key, never added back on its own) and can
// be saved as a backup file from Settings, in case the answer was the wrong one.
export function keepDeviceCopy(ctx: Ctx) {
  const { S } = ctx.get()
  if (!hasData(S)) return
  const state = clone(S)
  const server = serverBase(ctx)
  const uid = 'device-' + Date.now().toString(36)
  const name = t('This device, before signing in')
  putStashes(ctx, {
    ...ctx.device.stashes,
    [stashKey(server, uid)]: stashEntry(server, uid, name, { state, sync: null })
  })
}

export function keptChanges(ctx: Ctx) {
  return Object.values(ctx.device.stashes)
    .filter(e => e !== undefined)
    .map(({ server, uid, name, at }) => ({ server: server || null, uid, name, at }))
}

// The copy kept for one account (keptChanges' server and uid), to save as a backup file.
export function keptState(ctx: Ctx, server: string | null | undefined, uid: string) {
  return ctx.device.stashes[stashKey(server, uid)]?.state || null
}

// The copy kept for one account thrown away, from Settings (#1269): for a server that is not
// coming back, where "added back when it connects" never happens. Its photos and videos go
// with the next clean-up (savedMediaHashes no longer lists them). False if it is still there.
export async function dropKept(ctx: Ctx, server: string | null | undefined, uid: string) {
  const key = stashKey(server, uid)
  const kept = ctx.device.stashes[key]
  if (!kept) return false
  dropStashes(ctx, [key])
  if (await saveNow(ctx)) return true
  ctx.device = { ...ctx.device, stashes: { [key]: kept, ...ctx.device.stashes } }
  return false
}

const mediaOf = (S: unknown, stashes: Stashes) =>
  [S, ...Object.values(stashes).map(e => e?.state)].flatMap(one => [...keptHashes(one)])

/** Every photo and video file a restart may still ask for: of the copies kept aside, and of the save as it is on this
    device, which may be behind what is in memory. They stay for as long (lib/media-sync.ts localMediaGc, Reset
    everything). Rejects when the save cannot be read: nothing is to go then. */
export async function savedMediaHashes(ctx: Ctx) {
  if (ctx.saveDue || ctx.saving) await saveNow(ctx)
  // And those of a workout or an exercise that was set aside, which may yet be put back.
  const aside = listSetAside(ctx.device.owner).pieces.map(p => ({ workouts: [p.data], customEx: [p.data] }))
  const saved = JSON.parse((await readSave()) ?? '{}') as Partial<Save>
  return new Set([
    ...mediaOf(null, ctx.device.stashes),
    ...aside.flatMap(S => [...keptHashes(S)]),
    ...mediaOf(saved.S, saved.stashes ?? {}),
    ...(ctx.device.old ? await oldMedia() : [])
  ])
}
