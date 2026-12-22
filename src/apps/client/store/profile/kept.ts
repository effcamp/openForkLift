import { pendingRefCount } from '../../lib/media-owed.ts'
import { MOBILE, dropJsonFile, readJsonFile, saveJsonFile } from '../../lib/mobile.ts'
import { inNewDays, recsInNewDays } from '../../lib/new-days.ts'
import { strays } from '../../lib/record-sync.ts'
import { listSetAside, setAside, setAsideText } from '../../lib/set-aside.ts'
import { failed } from './connection.ts'
import { type Ctx } from './context.ts'
import { DEF, asState, clone, hasData } from './defaults.ts'
import { recsAfterMending } from './loading.ts'
import { carryActive } from './merging.ts'
import { inUnitWith, withOwnEdits } from './own-edits.ts'
import { localChanged, markOwed, owesOwn } from './owed.ts'
import { nativePersist } from './phone-file.ts'
import { loadRecs, putRecs, recsOf, saveRecs, serverLost, timedEdits } from './records.ts'
import { persist } from './saving.ts'
import { currentSession, isCurrent, serverBase } from './session.ts'
import { checked, tellSetAside } from './set-aside.ts'
import { KEY, RECORDS_KEY, STASH_KEY, ownerNow, readAdopt, recsShape, stashShape } from './storage.ts'
import { syncFromSaved } from './tabs.ts'
import { type LeaveResult, type Recs, type Session, type Stash, type Stashes, type Unsynced } from './types.ts'
import { t } from '@forklift/core/i18n'
import { sanitizeAccent } from '@forklift/core/accent'
import { keptHashes } from '@forklift/core/media-refs'
import { type State } from '@forklift/core/model'
import { mergeStates } from '@forklift/core/sync-merge'
import * as z from 'zod/mini'

export const STASH_FILE = 'opengym-stash.json'

/* The changes a forced sign-out or disconnect keeps, so that no change is ever lost silently.
   Keyed by server and account — '' for the server of a phone whose pairing was lost with its
   address — in localStorage and, on a phone, in a file beside the state mirror, since the
   sign-out wipes the rest. */
export function stashKey(server: string | null | undefined, uid: string) {
  return (server || '') + '|' + uid
}

export function storedStashes(ctx: Ctx): Stashes {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(STASH_KEY)
    const all = JSON.parse(raw ?? 'null') as unknown
    return all && typeof all === 'object' ? wholeStashes(ctx, all as Stashes) : {}
  } catch {
    // Not JSON: the next write would take its place, so it is kept as text first.
    if (raw && setAsideText(raw, ownerNow(), STASH_KEY)) tellSetAside(ctx, 1)
    return {}
  }
}

// A kept copy without an account or a profile in it cannot be given back to anyone.
export function wholeStashes(ctx: Ctx, all: Stashes): Stashes {
  const bad = Object.entries(all).filter(([, e]) => !z.safeParse(stashShape, e).success)
  if (!bad.length) return all
  const lost = bad.map(([key, data]) => ({ key: 'kept:' + key, data, why: 'value: object', lost: true, gone: true }))
  tellSetAside(ctx, setAside(lost, 'kept', ownerNow()))
  const keys = new Set(bad.map(([key]) => key))
  return Object.fromEntries(Object.entries(all).filter(([key]) => !keys.has(key)))
}

export async function readStashes(ctx: Ctx): Promise<Stashes> {
  let all = storedStashes(ctx)
  if (MOBILE) {
    const f = await readJsonFile(STASH_FILE)
    // The later of the two, where only one of the last writes had room.
    const inFile = f ? Object.entries(wholeStashes(ctx, f as Stashes)) : []
    all = { ...all, ...Object.fromEntries(inFile.filter(([key, e]) => !(Number(all[key]?.at) > Number(e?.at)))) }
  }
  return all
}

// True when at least one durable copy of the stashes was written.
export async function writeStashes(ctx: Ctx, all: Stashes) {
  const empty = !Object.keys(all).length
  let ok = false
  try {
    if (empty) localStorage.removeItem(STASH_KEY)
    else storeStashes(all)
    ok = true
  } catch {
    /* full */
  }
  if (MOBILE) {
    if (empty) await dropJsonFile(STASH_FILE)
    else ok = (await saveJsonFile(STASH_FILE, all)) || ok
  }
  ctx.set({ keptRev: ctx.get().keptRev + 1 })
  return ok || empty
}

// Without room for where the copies stood with the server too, the copies alone: then they are merged in whole.
function storeStashes(all: Stashes) {
  try {
    localStorage.setItem(STASH_KEY, JSON.stringify(all))
  } catch {
    const bare = Object.entries(all).map(([key, e]) => [key, e && { ...e, sync: undefined }])
    localStorage.setItem(STASH_KEY, JSON.stringify(Object.fromEntries(bare)))
  }
}

// A different account signing in on a copy whose session ended without a sign-out (it expired,
// was revoked, the server no longer knows the account) — or on a live one that still owes it or
// runs a workout: the copy goes, as it always has — it
// must not be pushed into the new account — but it is kept aside first, the way a forced
// sign-out keeps what it owed, for when that account comes back. Not only what it owed: a copy
// in step with a server that has since lost the account (rebuilt, the account deleted, the data
// directory gone) is the last one there is, and a workout running here never reached any server.
// A proper sign-out clears the owner first, so a shared device keeps nothing after one. Written
// to localStorage right here, since setUser wipes the copy straight after; on a phone the file
// follows, and pairing waits for it (`keeping`) before it goes on. Kept changes can be saved as a
// backup file from Settings (keptState), to import into another profile.
//
// `own`: isOwnCopy, as it was before this sign-in.
export function keepForPrevious(ctx: Ctx, uid: string, { wasHeld, own }: { wasHeld: boolean; own: boolean }) {
  syncFromSaved(ctx)
  const S = ctx.get().S
  // Still signed in: an account switch on a live session.
  const live = ctx.get().user?.id === uid
  // A copy still held for that account's sign-in question (an adoption another sign-in cut
  // short) is kept too, marked like stashOwed marks one, to be asked about again.
  const held = live && wasHeld && hasData(S)
  if (!worthKeeping(ctx, live && !held)) return
  const server = serverBase(ctx)
  const key = stashKey(server, uid)
  const all = storedStashes(ctx)
  const before = all[key]
  const copy = withKept(ctx, { state: S, sync: own ? syncOf(ctx, uid) : null }, before)
  const entry = stashEntry(server, uid, nameOf(ctx, uid), copy, held || before?.adopt)
  all[key] = entry
  storeInPlaceOfCopy(all)
  ctx.set({ keptRev: ctx.get().keptRev + 1 })
  if (MOBILE)
    ctx.keeping = readStashes(ctx)
      .then(f => writeStashes(ctx, { ...f, [key]: entry }))
      .then(
        () => {},
        () => {}
      )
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
  if (name) return name
  try {
    return localStorage.getItem('gym_owner_name') || ''
  } catch {
    return '' // the id then
  }
}

// A second full copy beside the first may not fit (a profile near the size limit): the copy
// in storage is wiped next anyway, with what the sync knows of it, so they make the room.
function storeInPlaceOfCopy(all: Stashes) {
  try {
    localStorage.setItem(STASH_KEY, JSON.stringify(all))
  } catch {
    try {
      localStorage.removeItem(KEY)
      localStorage.removeItem(RECORDS_KEY)
      storeStashes(all)
    } catch {
      /* still full — the file may still take it */
    }
  }
}

/** A copy, and where it stood with the server; `sync` null when that is not known. */
interface Copy {
  state: State
  sync: Recs | null
}

/** Whether the copy here is this account's own. While a sign-in's question is open it is not, and what the sync has
    read of the account by then says nothing of it: everything the account has would count as deleted. */
export function isOwnCopy(ctx: Ctx, uid: string): boolean {
  const m = readAdopt()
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
  const stray = strays(S, e.sync, broken)
  if (!broken.length && !stray.length) return { state: S, sync: e.sync }
  const mended = recsAfterMending(S, e.sync, broken, stray)
  return { state: mended.S, sync: mended.recs }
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

export async function stashOwed(ctx: Ctx) {
  const user = ctx.get().user
  if (!user) return true
  const all = await readStashes(ctx)
  // What the sync knows is read from storage: the copy has to be the one saved with it, also by another tab.
  syncFromSaved(ctx)
  const server = serverBase(ctx)
  const key = stashKey(server, user.id)
  const before = all[key]
  const sync = isOwnCopy(ctx, user.id) ? syncOf(ctx, user.id) : null
  const copy = withKept(ctx, { state: ctx.get().S, sync }, before)
  all[key] = stashEntry(server, user.id, user.name || '', copy, ctx.adoptHold || before?.adopt)
  return writeStashes(ctx, all)
}

// A workout running here is never on the server (a push leaves `active` out), so a sign-out
// with nothing owed used to wipe it. It is kept aside the way owed changes are, on its own:
// the rest of the copy is the server's already, and a shared device keeps no more of the
// account than it has to. It comes back on the next sign-in here as this account (applyStash).
export async function stashActive(ctx: Ctx) {
  const user = ctx.get().user
  const a = ctx.get().S.active
  if (!user || !a) return true
  const all = await readStashes(ctx)
  const server = serverBase(ctx)
  const key = stashKey(server, user.id)
  const prev = all[key]
  const state = prev
    ? clone(prev.state)
    : asState(Object.assign(clone(DEF), { _ts: 0, unit: ctx.get().S.unit || 'kg' }))
  state.active = clone(carryActive(ctx.get().S, state))
  all[key] = stashEntry(server, user.id, user.name || '', { state, sync: prev?.sync ?? null }, prev?.adopt)
  return writeStashes(ctx, all)
}

// Back on the server and account a forced sign-out or disconnect left: the kept copy goes on from where it stood,
// as one that was only offline (goOn), so what was not sent goes out and nothing else of it. Then the stash goes.
// If the push does not land, the copy itself owes it from here and nothing wipes it.
export async function applyStash(ctx: Ctx) {
  const user = ctx.get().user
  if (!user) return
  const tok = currentSession(ctx)
  const all = await readStashes(ctx)
  if (!isCurrent(ctx, tok)) return
  const exact = stashKey(serverBase(ctx), user.id)
  const keys = Object.keys(all).filter(k => k === exact || (all[k]?.uid === user.id && !all[k]?.server))
  if (!keys.length) return
  const now = { ...loadRecs(ctx) }
  const whole: (Copy & { adopt?: boolean })[] = []
  for (const e of keys.map(k => all[k]).filter(e => e !== undefined)) {
    const { state, sync } = readKept(ctx, e)
    let same: boolean
    try {
      // As it was kept, before anything of it was mended: that sets the cursor back.
      same = !!sync && !!e.sync && (await sameServer(ctx, tok, now, e.sync))
    } catch (err) {
      if (isCurrent(ctx, tok)) failed(ctx, err)
      return // the stash stays for the next start
    }
    if (!isCurrent(ctx, tok)) return
    if (!same || !sync) whole.push({ state, sync, adopt: e.adopt })
    else if (!(await goOn(ctx, tok, state, sync))) return
  }
  if (whole.length) await mergeWhole(ctx, whole)
  // Another account since: the stash stays as it is (that switch kept this copy aside again).
  // Read once more, so a stash written meanwhile is not written over with the older read.
  if (!isCurrent(ctx, tok)) return
  if ((ctx.storeLag || ctx.get().unsaved) && localChanged(ctx)) return // not saved here for want of room: the stash is the only one that is
  const left = await readStashes(ctx)
  if (!isCurrent(ctx, tok)) return
  for (const k of keys) delete left[k]
  await writeStashes(ctx, left)
}

// The kept copy in place of the one here, with where it stood with the server (#451), as if this device had only been
// offline: the pull brings what was changed elsewhere since, and the edits go out with their own times, for the
// server to weigh. What this copy holds that was not sent either goes along. False when it was not done, because
// this account was left meanwhile (or the tour shows a copy of its own).
async function goOn(ctx: Ctx, tok: Session, state: State, sync: Recs): Promise<boolean> {
  // One on its way would land in another copy than it was asked for, and move the cursor past what this one lacks.
  while (ctx.pulling || ctx.pushing) await (ctx.pulling ?? ctx.pushing)
  if (!isCurrent(ctx, tok) || ctx.sandbox) return false
  syncFromSaved(ctx)
  const here = ctx.get().S
  const own = loadRecs(ctx)
  const { S, known, edits } = withOwnEdits(here, { ...own, edits: timedEdits(ctx, own, here) }, state, sync)
  S.active = carryActive(inUnitWith(here, S), S) ?? carryActive(inUnitWith(state, S), S)
  S._ts = Math.max(Number(here._ts) || 0, Number(state._ts) || 0)
  // Stopped between these, the next start is a first pull and the stash is still there. Beside what the sync knows
  // of the copy it replaces, what the kept one lacks would go out as deleted.
  localStorage.removeItem(RECORDS_KEY)
  persist(ctx, S, false, false)
  putRecs(loadRecs(ctx), { ...sync, known, edits, cursor: Math.min(own.cursor, sync.cursor) })
  saveRecs(ctx)
  markOwed(ctx, true)
  if (MOBILE) await nativePersist(ctx, true) // the durable copy holds it before the stash goes
  await ctx.get().pullState()
  return isCurrent(ctx, tok)
}

// Kept copies that do not say what was not sent (kept by an older version of the app, or before the account's own
// copy was there), or whose server has lost what it had since: merged in whole like a conflict
// (core/sync-merge.ts), marked owed and pushed.
async function mergeWhole(ctx: Ctx, kept: (Copy & { adopt?: boolean })[]) {
  const S = ctx.get().S
  let merged = S
  for (const k of kept) merged = k.adopt ? mergeStates(merged, k.state, { prefer: 'a' }) : mergeStates(merged, k.state)
  merged = asState(Object.assign(clone(DEF), merged))
  // A kept running workout comes back in the unit of the copy it joins: the account may have
  // switched to lb (converting every weight) since it was kept in kg.
  merged.active = S.active || kept.map(k => carryActive(k.state, merged)).find(Boolean) || null
  persist(ctx, merged, false)
  markOwed(ctx, true)
  if (MOBILE) await nativePersist(ctx, true) // the durable copy holds it before the stash goes
  await ctx.get().pushState()
}

// "Keep profile as is": what this device held before the sign-in leaves the screen, but not the
// device. It is kept aside like a kept change (its own key, never added back on its own) and can
// be saved as a backup file from Settings, in case the answer was the wrong one.
export async function keepAside(ctx: Ctx, S: State, name: string, keepUid?: string) {
  if (!hasData(S)) return
  const state = clone(S)
  const all = await readStashes(ctx)
  const uid = keepUid || 'device-' + Date.now().toString(36)
  all[stashKey(serverBase(ctx), uid)] = stashEntry(serverBase(ctx), uid, name, { state, sync: null })
  await writeStashes(ctx, all)
  ctx.set({ keptRev: ctx.get().keptRev + 1 })
}

export function keepDeviceCopy(ctx: Ctx) {
  return keepAside(ctx, ctx.get().S, t('This device, before signing in'))
}

export async function keptChanges(ctx: Ctx) {
  const all = await readStashes(ctx)
  return Object.values(all)
    .filter(e => e !== undefined)
    .map(({ server, uid, name, at }) => ({ server: server || null, uid, name, at }))
}

// The copy kept for one account (keptChanges' server and uid), to save as a backup file.
export async function keptState(ctx: Ctx, server: string | null | undefined, uid: string) {
  const all = await readStashes(ctx)
  return all[stashKey(server, uid)]?.state || null
}

// The copy kept for one account thrown away, from Settings (#1269): for a server that is not
// coming back, where "added back when it connects" never happens. Its photos and videos go
// with the next clean-up (stashedMediaHashes no longer lists them). False if it is still there.
export async function dropKept(ctx: Ctx, server: string | null | undefined, uid: string) {
  const all = await readStashes(ctx)
  const key = stashKey(server, uid)
  if (!all[key]) return false
  delete all[key]
  await writeStashes(ctx, all)
  return !(await readStashes(ctx))[key] // the file still has it when it could not be written
}

// Every photo and video file the stashes refer to: they are kept on this device for as long
// as the stash is (lib/media-sync.ts localMediaGc, Reset everything).
export async function stashedMediaHashes(ctx: Ctx) {
  const all = await readStashes(ctx)
  // And those of a workout or an exercise that was set aside, which may yet be put back.
  const aside = listSetAside(ownerNow()).pieces.map(p => ({ workouts: [p.data], customEx: [p.data] }))
  return new Set([...Object.values(all).map(e => e?.state), ...aside].flatMap(S => [...keptHashes(S)]))
}
