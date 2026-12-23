import type { ImportConflict, ServerDoc } from './types.ts'
import { mediaStore } from '../../lib/media-store.ts'
import { MOBILE, writeAutoBackup } from '../../lib/mobile.ts'
import { type Ctx } from './context.ts'
import { DEF, asState, clone, freshState } from './defaults.ts'
import { carryActive } from './in-unit.ts'
import { owes } from './owed.ts'
import { dropUnread, loadRecs, noteReplaced, serverDoc, standOn, switchedBy } from './records.ts'
import { persist } from './saving.ts'
import { currentSession, isCurrent } from './session.ts'
import { sanitizeAccent } from '@forklift/core/accent'
import { type State } from '@forklift/core/model'
import {
  entryKey,
  highestStamp,
  keepReset,
  mergeResetIds,
  mergeStates,
  resetIdsOf,
  stampReplace,
  stampRestore,
  type Doc
} from '@forklift/core/sync-merge'

export const AUTO_BACKUP_SOON_MS = 2000 // several photos picked at once make one backup

// Whether `next` has a workout photo or video that `prev` had on none of its workouts.
export function workoutMediaHashes(S: Partial<State> | null | undefined): string[] {
  return (Array.isArray(S?.workouts) ? S.workouts : []).flatMap(w =>
    Array.isArray(w?.media)
      ? (w.media as ({ hash?: unknown } | null)[])
          .map(m => m?.hash)
          .filter((h): h is string => typeof h === 'string' && !!h)
      : []
  )
}

export function gainedWorkoutMedia(prev: State, next: State) {
  const had = new Set(workoutMediaHashes(prev))
  return workoutMediaHashes(next).some(h => !had.has(h))
}

// Settings → Reset everything: a new profile (freshState), stamped with when (`resetAt`).
// It replaces what the server has. The stamp is for a merge of two whole copies: one that has not seen the reset
// adds only what was made after it, instead of bringing the whole profile back (core/sync-merge.ts).
//
// With it goes `resetIds`, the names of every entry the reset wiped: this copy's, the earlier
// resets' (a copy older than those too is still judged right), and the server's once it
// answers — it may hold entries this device never pulled. A device that has not seen the
// reset loses exactly those, and keeps whatever else it holds, whatever its dates say.
// Resolves once the server's names are in (or could not be had).
export function resetEverything(ctx: Ctx) {
  const cur = ctx.get().S
  const S = freshState()
  S.resetAt = Math.max(Date.now(), highestStamp(cur) + 1)
  S.resetIds = mergeResetIds(cur.resetIds, resetIdsOf(cur))
  ctx.get().replaceState(S, !!ctx.get().user)
  if (!ctx.get().user) return Promise.resolve()
  const tok = currentSession(ctx)
  return serverDoc(ctx, tok)
    .then(res => {
      if (!res || !isCurrent(ctx, tok)) return
      const now = ctx.get().S
      if (!res?.state || now.resetAt !== S.resetAt) return
      const ids = mergeResetIds(
        now.resetIds,
        mergeResetIds(res.state.resetIds as Record<string, unknown> | undefined, resetIdsOf(res.state))
      )
      if (JSON.stringify(ids) === JSON.stringify(now.resetIds)) return
      persist(ctx, Object.assign(clone(now), { resetIds: ids }), true)
    })
    .catch(() => {})
}

// Before a backup replaces this copy (Settings → Import): the workouts the server holds that the
// backup does not — logged since it was made, or on another device meanwhile. The import is a
// deliberate replace and deletes them from the profile; the confirm says so and offers to merge
// them in instead (importBackup). null when there are none, when nobody is signed in, or when
// the server cannot be asked — the replace then goes as it always has.
export async function importConflict(
  ctx: Ctx,
  backup: Partial<State> | null | undefined
): Promise<ImportConflict | null> {
  // No account (a phone in local mode, a guest): this copy is the only one there is, so the
  // workouts it holds that the backup lacks are asked about the same way, never just replaced.
  if (!ctx.get().user) {
    const key = (w: Doc) => entryKey('workouts', w)
    const inBackup = new Set((Array.isArray(backup?.workouts) ? backup.workouts : []).filter(Boolean).map(key))
    const here = (ctx.get().S.workouts || []).filter(w => w && !inBackup.has(key(w))).length
    return here ? { workouts: here, state: ctx.get().S, device: true } : null
  }
  let res
  const tok = currentSession(ctx)
  try {
    res = await serverDoc(ctx, tok)
  } catch {
    return null
  }
  if (!res || !isCurrent(ctx, tok)) return null
  const state = res.state
  ctx.importRead = { uid: ctx.get().user?.id, doc: res, sent: {} }
  if (!state) return null
  const key = (w: Doc) => entryKey('workouts', w)
  const inBackup = new Set((Array.isArray(backup?.workouts) ? backup.workouts : []).filter(Boolean).map(key))
  const server = (Array.isArray(state.workouts) ? state.workouts : []).filter(Boolean)
  const onServer = new Set(server.map(key))
  const workouts = server.filter(w => !inBackup.has(key(w))).length
  // This device's own workouts the server has not received yet go the same way, and count too.
  const mine = owes(ctx)
    ? (ctx.get().S.workouts || []).filter(w => w && !inBackup.has(key(w)) && !onServer.has(key(w))).length
    : 0
  return workouts + mine ? { workouts: workouts + mine, state, doc: res, local: mine > 0 || owes(ctx) } : null
}

// A backup in place of this copy. With `mergeWith` — importConflict's answer — the server's copy
// is merged in instead of replaced (with this device's changes not yet on it, when there are
// any): the backup's settings and plan, every entry of all of them (mergeStates with the backup
// preferred, in the backup's unit), weighed against what was read then like any other change, so a
// workout logged meanwhile elsewhere, or here, is not lost either.
//
// Either way the backup is a deliberate add-back (core/sync-merge.ts stampRestore): what it holds
// stays, though this device or the server recorded it as deleted since, and its settings and
// plan are the latest choice, on every device. The replace goes by what the check
// read (or this copy's own lists): a change another device synced meanwhile is merged in, not wiped.
export function importBackup(
  ctx: Ctx,
  backup: Partial<State>,
  { mergeWith }: { mergeWith?: ImportConflict | null } = {}
) {
  const cur = ctx.get().S
  const uid = ctx.get().user?.id
  const read = takeRead(ctx)
  const doc = mergeWith?.doc ?? read?.doc ?? null
  const server = doc?.state || null
  const now = Math.max(Date.now(), highestStamp(cur) + 1, highestStamp(server) + 1, highestStamp(backup) + 1)
  const next = asState(sanitizeAccent(Object.assign(clone(DEF), backup)))
  // What it meets is converted to its unit, also when its own last switch changed only the label.
  delete next.unitSet
  // A workout running here lives on this device only: no backup and no server copy holds it,
  // so the import keeps it (in the backup's unit). Only with none running does a backup taken
  // mid-workout bring its own session back. Both the replace and "Merge them in" dropped it.
  const running = carryActive(cur, next) || next.active || null
  const imported: Import = { cur, next, now, running, sent: read?.sent ?? {} }
  if (mergeWith?.device && !uid) mergeHere(ctx, imported)
  else if (mergeWith?.state && uid && doc) mergeWithServer(ctx, imported, mergeWith, doc)
  else replaceWith(ctx, imported, doc)
}

/** What importConflict read for this account. */
function takeRead(ctx: Ctx) {
  const read = ctx.importRead
  ctx.importRead = null
  return read?.uid === ctx.get().user?.id ? read : null
}

/** A backup on its way in, beside the copy it meets. */
interface Import {
  cur: State
  next: State
  /** After every stamp any of the copies carries. */
  now: number
  running: State['active']
  /** What this device sent since the server was read for it. */
  sent: Sent
}
type Sent = NonNullable<Ctx['importRead']>['sent']

// No account: "Merge them in" joins this copy's own entries into the backup's.
function mergeHere(ctx: Ctx, { cur, next, now, running }: Import) {
  const merged = keepReset(cur, asState(Object.assign(clone(DEF), mergeStates(next, cur, { prefer: 'a' }))))
  stampRestore(merged, [cur, next], now)
  merged._ts = now
  merged.active = carryActive({ unit: next.unit, active: running }, merged)
  persist(ctx, merged, false)
}

function replaceWith(ctx: Ctx, { cur, next, now, running, sent }: Import, doc: ServerDoc | null) {
  const server = doc?.state ?? null
  const uid = ctx.get().user?.id
  stampRestore(next, [cur, server], now)
  // …and like a reset of what it replaces: an unsent change of another device from before it
  // no longer brings the replaced workouts back (core/sync-merge.ts stampReplace).
  stampReplace(next, [cur, server].filter(Boolean), now)
  next._ts = now
  next.active = running
  replaceAll(ctx, next, !!uid, { doc, sent })
}

function mergeWithServer(
  ctx: Ctx,
  { cur, next, now, running, sent }: Import,
  mergeWith: ImportConflict,
  doc: ServerDoc
) {
  const server = mergeWith.state
  const others = mergeWith.local ? mergeStates<Doc>(cur, server) : server
  // The merge keeps the backup's reset stamp (prefer); a later one this copy or the server's
  // holds stays, as it does on a replace.
  const merged = keepReset(
    others,
    keepReset(cur, asState(Object.assign(clone(DEF), mergeStates<Doc>(next, others, { prefer: 'a' }))))
  )
  stampRestore(merged, [cur, server, next], now)
  merged._ts = now
  merged.active = carryActive({ unit: next.unit, active: running }, merged)
  switchedBy(ctx, cur, merged)
  const waited = { ...sent, ...loadRecs(ctx).pending }
  standOn(ctx, doc, () => persist(ctx, merged, true, true, false))
  noteReplaced(ctx, waited)
}

// A replace that is meant to reach the server (backup import, reset) is a deliberate
// overwrite: the sync it arms deletes on the server every record the server holds that this
// copy lacks — or, given what the server held when it was asked (`doc`, an import; null when it
// could not be asked), only those, so a record another device wrote since stays. It never takes
// the reset stamp back (keepReset).
export function replaceState(ctx: Ctx, S: State, push = false, { doc }: { doc?: ServerDoc | null } = {}) {
  replaceAll(ctx, S, push, { doc, sent: {} })
}

function replaceAll(ctx: Ctx, S: State, push: boolean, { doc, sent }: { doc?: ServerDoc | null; sent: Sent }) {
  const cur = ctx.get().S
  const next = keepReset(cur, clone(S))
  if (!push || !ctx.get().user) {
    persist(ctx, next, false)
    return
  }
  switchedBy(ctx, cur, next)
  const waited = { ...sent, ...loadRecs(ctx).pending }
  if (doc) standOn(ctx, doc, () => persist(ctx, next, true, true, false))
  else persist(ctx, next, true)
  if (doc === undefined) ctx.forceNext = true
  noteReplaced(ctx, waited)
  dropUnread(ctx)
}

// Fires after the moments where losing local data would actually hurt — a workout just
// logged, a routine just edited — not on every keystroke. No-op off mobile or with the
// setting off; the app's own save (save.ts) already has every change.
export function autoBackupNow(ctx: Ctx) {
  const S = ctx.get().S
  if (MOBILE && S.autoBackup) void writeAutoBackup(S)
}

// Demo build only: drop the seeded example profile back in (Settings → "Reset demo data").
// Dynamic import so the generator never ships in a self-hosted bundle.
export async function resetDemo(ctx: Ctx) {
  const { buildDemoState } = await import('@forklift/core/demoSeed')
  persist(ctx, asState(Object.assign(clone(DEF), buildDemoState())), false)
  // The demo's photos and videos were only ever in this browser, and the reset takes them too.
  await mediaStore.clearAll().catch(() => {})
}
