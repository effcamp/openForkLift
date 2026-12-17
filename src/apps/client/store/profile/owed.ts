import { pendingRefCount } from '../../lib/media-owed.ts'
import { countPending } from '../../lib/record-sync.ts'
import { type Ctx } from './context.ts'
import { hasData } from './defaults.ts'
import { loadRecs } from './records.ts'
import { DIRTY_KEY, SYNC_KEY, readStoredSync, storedOwed } from './storage.ts'
import { type Meta, type Recs, type SyncBase } from './types.ts'
import { type State } from '@forklift/core/model'

export function metaOf(ctx: Ctx, S: State = ctx.get().S): Meta {
  let m = ctx.meta.get(S)
  if (!m) {
    m = { base: readStoredSync(), owed: storedOwed() }
    ctx.meta.set(S, m)
  }
  return m
}

export function saveMarker(ctx: Ctx, base: SyncBase | null) {
  try {
    if (!base || ctx.storeLag) {
      localStorage.removeItem(SYNC_KEY)
      return
    }
    const v = JSON.stringify(base)
    // Unchanged, it is not written again: other tabs react to this key moving (see below).
    if (localStorage.getItem(SYNC_KEY) !== v) localStorage.setItem(SYNC_KEY, v)
  } catch {
    /* storage refused — the copy in memory still knows */
  }
}

export function saveOwed(ctx: Ctx, owed: boolean) {
  try {
    if (owed || ctx.storeLag) localStorage.setItem(DIRTY_KEY, '1')
    else localStorage.removeItem(DIRTY_KEY)
  } catch {
    /* as above */
  }
}

// `wid`: the write id of the server's document at that revision (src/services/api/server.ts PUT /api/data):
// the same `rev` after the server went back in time names a different document.
export function writeSync(ctx: Ctx, rev: number, ts: number | undefined, wid?: unknown) {
  const base: SyncBase = { rev, ts: ts || 0, ...(typeof wid === 'string' ? { wid } : {}) }
  ctx.meta.set(ctx.get().S, { ...metaOf(ctx), base })
  saveMarker(ctx, base)
}

export function dropSync(ctx: Ctx) {
  ctx.meta.set(ctx.get().S, { ...metaOf(ctx), base: null })
  saveMarker(ctx, null)
}

/** Where the copy stands after a merge: at the revision merged with, or nowhere when the server named none. */
export function standAt(ctx: Ctx, rev: number | null | undefined, ts: number, wid?: unknown) {
  if (rev == null) dropSync(ctx)
  else writeSync(ctx, rev, ts, wid)
}

export function markOwed(ctx: Ctx, owed: boolean) {
  ctx.meta.set(ctx.get().S, { ...metaOf(ctx), owed })
  saveOwed(ctx, owed)
}

// Whether anything here is still on its way to the server: a push that failed, one waiting in
// the debounce or in flight, a change made while boot was pulling, or a copy changed since the
// copy that differs from what this device last agreed with the server about.
// A copy that never synced records here (one an older version kept) owes whatever it holds.
export function recsSynced(r: Recs) {
  return !!(r.cursor || Object.keys(r.known).length)
}

export function localChanged(ctx: Ctx) {
  if (!ctx.get()?.user) return false
  const r = loadRecs(ctx)
  return recsSynced(r) ? countPending(ctx.get().S, r.known) > 0 : hasData(ctx.get().S)
}

// A sign-in whose question is still open (adoptHold, e.g. its GET failed) holds a copy that has
// reached no server yet: with any data in it, it is owed, so a sign-out asks and keeps it aside
// instead of wiping the guest's history and what was logged during the hold.
export function owesOwn(ctx: Ctx) {
  return metaOf(ctx).owed || ctx.pushPending || ctx.pushTm !== null || !!ctx.pushing || localChanged(ctx)
}

export function owes(ctx: Ctx) {
  return owesOwn(ctx) || (ctx.adoptHold && hasData(ctx.get().S))
}

// What this device holds that the server has not seen: `owed` when anything would be lost by
// wiping the copy now, `count` how many workouts, weigh-ins, routines and custom exercises
// differ from the last copy the two agreed on (plus one for settings and the plan) — null
// when the device has no record of that copy (it last agreed with the server under an older
// version), and then only `owed` is known.
//
// `media` counts the custom exercises whose photo or video the server has not confirmed
// (lib/media-owed.ts); present only when there are any, and they are owed on their own.
export function unsyncedChanges(ctx: Ctx) {
  if (!ctx.get().user) return { owed: false, count: 0 }
  const media = pendingRefCount(ctx.get().S)
  const withMedia = media ? { media } : {}
  const r = loadRecs(ctx)
  // Never synced as records here: owed or not, but how many is not known.
  if (!recsSynced(r)) {
    const owed = owes(ctx)
    return { owed: owed || media > 0, count: owed ? null : 0, ...withMedia }
  }
  const count = countPending(ctx.get().S, r.known)
  return { owed: count > 0 || media > 0, count, ...withMedia }
}
