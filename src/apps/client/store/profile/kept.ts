import { pendingRefCount } from '../../lib/media-owed.ts'
import { MOBILE, readJsonFile, writeJsonFile } from '../../lib/mobile.ts'
import { listSetAside, setAside, setAsideText } from '../../lib/set-aside.ts'
import { type Ctx } from './context.ts'
import { DEF, asState, clone, hasData } from './defaults.ts'
import { carryActive } from './merging.ts'
import { markOwed, owesOwn } from './owed.ts'
import { nativePersist } from './phone-file.ts'
import { persist } from './saving.ts'
import { currentSession, isCurrent, serverBase } from './session.ts'
import { readable, tellSetAside } from './set-aside.ts'
import { KEY, STASH_KEY, ownerNow, stashShape } from './storage.ts'
import { syncFromSaved } from './tabs.ts'
import { type LeaveResult, type Stash, type Stashes, type Unsynced } from './types.ts'
import { t } from '@forklift/core/i18n'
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
    if (f && typeof f === 'object') all = { ...all, ...wholeStashes(ctx, f as Stashes) }
  }
  return all
}

// True when at least one durable copy of the stashes was written.
export async function writeStashes(ctx: Ctx, all: Stashes) {
  const empty = !Object.keys(all).length
  let ok = false
  try {
    if (empty) localStorage.removeItem(STASH_KEY)
    else localStorage.setItem(STASH_KEY, JSON.stringify(all))
    ok = true
  } catch {
    /* full */
  }
  if (MOBILE) {
    await writeJsonFile(STASH_FILE, all)
    const back = await readJsonFile(STASH_FILE)
    ok = ok || (!!back && Object.keys(back).length === Object.keys(all).length)
  }
  ctx.set({ keptRev: ctx.get().keptRev + 1 })
  return ok || empty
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
export function keepForPrevious(ctx: Ctx, uid: string, wasHeld = false) {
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
  const state = withKept(S, before?.state)
  const entry = stashEntry(server, uid, nameOf(ctx, uid), state, held || before?.adopt)
  all[key] = entry
  storeInPlaceOfCopy(JSON.stringify(all))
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
// in storage is wiped next anyway, so it makes the room.
function storeInPlaceOfCopy(stashes: string) {
  try {
    localStorage.setItem(STASH_KEY, stashes)
  } catch {
    try {
      localStorage.removeItem(KEY)
      localStorage.setItem(STASH_KEY, stashes)
    } catch {
      /* still full — the file may still take it */
    }
  }
}

// This copy joined with the one already kept for its account. Each running workout goes in the kept
// copy's unit (carryActive), never a kg session under lb.
function withKept(S: State, prev: State | undefined): State {
  const state = prev ? mergeStates(S, prev) : clone(S)
  state.active = carryActive(S, state) || carryActive(prev, state) || null
  return state
}

// `adopt`: kept while a sign-in's question was open. A copy that was never this account's, added back
// like an answered "Add them" (applyStash), the account's settings and history first.
function stashEntry(server: string | null, uid: string, name: string, state: State, adopt?: boolean): Stash {
  return { server: server || null, uid, name, at: Date.now(), state, ...(adopt ? { adopt: true } : {}) }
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
  const server = serverBase(ctx)
  const key = stashKey(server, user.id)
  const before = all[key]
  const state = withKept(ctx.get().S, before?.state)
  all[key] = stashEntry(server, user.id, user.name || '', state, ctx.adoptHold || before?.adopt)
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
  const prev = all[key]?.state
  const state = prev ? clone(prev) : asState(Object.assign(clone(DEF), { _ts: 0, unit: ctx.get().S.unit || 'kg' }))
  state.active = clone(carryActive(ctx.get().S, state))
  all[key] = stashEntry(server, user.id, user.name || '', state)
  return writeStashes(ctx, all)
}

// Back on the server and account a forced sign-out or disconnect left: the kept changes are
// merged in like a conflict (core/sync-merge.ts), marked owed and pushed, and the stash goes.
// If the push does not land, the copy itself owes them from here and nothing wipes it.
export async function applyStash(ctx: Ctx) {
  const user = ctx.get().user
  if (!user) return
  const tok = currentSession(ctx)
  const all = await readStashes(ctx)
  if (!isCurrent(ctx, tok)) return
  const exact = stashKey(serverBase(ctx), user.id)
  const keys = Object.keys(all).filter(k => k === exact || (all[k]?.uid === user.id && !all[k]?.server))
  if (!keys.length) return
  const S = ctx.get().S
  let merged = S
  // Every key read from `all` above.
  const kept = keys.map(k => ({ state: readable(ctx, all[k]!.state, 'kept'), adopt: all[k]!.adopt }))
  for (const k of kept) merged = k.adopt ? mergeStates(merged, k.state, { prefer: 'a' }) : mergeStates(merged, k.state)
  merged = asState(Object.assign(clone(DEF), merged))
  // A kept running workout comes back in the unit of the copy it joins: the account may have
  // switched to lb (converting every weight) since it was kept in kg.
  merged.active = S.active || kept.map(k => carryActive(k.state, merged)).find(Boolean) || null
  persist(ctx, merged, false)
  markOwed(ctx, true)
  if (MOBILE) await nativePersist(ctx, true) // the durable copy holds it before the stash goes
  await ctx.get().pushState()
  // Another account since: the stash stays as it is (that switch kept this copy aside again).
  // Read once more, so a stash written meanwhile is not written over with the older read.
  if (!isCurrent(ctx, tok)) return
  const now = await readStashes(ctx)
  if (!isCurrent(ctx, tok)) return
  for (const k of keys) delete now[k]
  await writeStashes(ctx, now)
}

// "Keep profile as is": what this device held before the sign-in leaves the screen, but not the
// device. It is kept aside like a kept change (its own key, never added back on its own) and can
// be saved as a backup file from Settings, in case the answer was the wrong one.
export async function keepAside(ctx: Ctx, S: State, name: string, keepUid?: string) {
  if (!hasData(S)) return
  const state = clone(S)
  const all = await readStashes(ctx)
  const uid = keepUid || 'device-' + Date.now().toString(36)
  all[stashKey(serverBase(ctx), uid)] = stashEntry(serverBase(ctx), uid, name, state)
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
// with the next clean-up (stashedMediaHashes no longer lists them). False if nothing went.
export async function dropKept(ctx: Ctx, server: string | null | undefined, uid: string) {
  const all = await readStashes(ctx)
  const key = stashKey(server, uid)
  if (!all[key]) return false
  delete all[key]
  return writeStashes(ctx, all)
}

// Every photo and video file the stashes refer to: they are kept on this device for as long
// as the stash is (lib/media-sync.ts localMediaGc, Reset everything).
export async function stashedMediaHashes(ctx: Ctx) {
  const all = await readStashes(ctx)
  // And those of a workout or an exercise that was set aside, which may yet be put back.
  const aside = listSetAside(ownerNow()).pieces.map(p => ({ workouts: [p.data], customEx: [p.data] }))
  return new Set([...Object.values(all).map(e => e?.state), ...aside].flatMap(S => [...keptHashes(S)]))
}
