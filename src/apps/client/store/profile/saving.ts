import { MOBILE } from '../../lib/mobile.ts'
import { stateJson } from '../../lib/state-json.ts'
import { type Ctx } from './context.ts'
import { hasData } from './defaults.ts'
import { keepAside } from './kept.ts'
import { metaOf, saveMarker, saveOwed } from './owed.ts'
import { nativePersist } from './phone-file.ts'
import { serverNow } from './records.ts'
import { say } from './say.ts'
import { KEY, SYNC_KEY, WID_KEY, WID_OWNER_KEY, readOwner, storedOwed } from './storage.ts'
import { joinSaved, takeSaved } from './tabs.ts'
import type { SyncBase, Timer } from './types.ts'
import { registerExerciseAliases } from '@forklift/core/exercise-aliases'
import { healCustomEx, registerCustom } from '@forklift/core/exercises'
import { t } from '@forklift/core/i18n'
import { type State, type Workout } from '@forklift/core/model'

// What moves a running workout (persist): it starts or ends, an exercise or a set comes or goes, a
// set or one side of it is ticked. Weights, reps and the rest of what is typed are left out.
export function workoutShape(a: Workout | null | undefined) {
  return a
    ? JSON.stringify([
        a.id,
        a.start,
        (a.entries || []).map(e => [e.id, (e.sets || []).map(x => [!!x.done, !!x.sides?.L?.done, !!x.sides?.R?.done])])
      ])
    : null
}

export function stopTimer(tm: Timer | null) {
  if (tm != null) clearTimeout(tm)
}

export function live(ctx: Ctx) {
  return ctx.sandbox ? ctx.sandbox.real : ctx.get().S
}

// A tab whose owner changed under it (another tab signed in or out) does not write: its copy is
// not the new owner's, and written, it went into that owner's copy, settings and all, and on to
// the server (QA 2026-10-06). Once the new owner's copy is saved it takes that copy as it is.
// What it was asked to save was made on the empty copy it holds meanwhile, never on the previous
// owner's: that small change is kept aside, as "Keep profile as is" keeps a device's copy.
export function refuseStale(ctx: Ctx, S: State) {
  if (!ctx.handedOver) return false
  takeSaved(ctx)
  stopTimer(ctx.pushTm)
  ctx.pushTm = null
  if (hasData(S)) keepAside(ctx, S, t('This device, before signing in'), ctx.staleUid).catch(() => {})
  return true
}

// `_ts` is when this device last changed the data; the entry stamps the merges of two copies
// read (core/sync-merge.ts) build on it. A copy merely adopted from the server or the file mirror
// keeps the stamp it came with: re-stamping a read would make an unchanged copy look newer than
// a real change made on another device. A change is never stamped
// before the revision it builds on: that stamp came from the clock of whichever device wrote
// it, and with this clock behind, the change looked older than its own base — unchanged — and
// a pull replaced it with the server's copy.
export function persist(ctx: Ctx, S: State, push = true, stamp = true) {
  if (ctx.sandbox) {
    ctx.set({ S })
    return
  }
  if (refuseStale(ctx, S)) return
  const { base, owed } = metaOf(ctx) // the copy being replaced; the new one stands where it stood
  const joined = joinSaved(ctx, S, ctx.get()?.S)
  if (joined) S = joined
  // A join holds another tab's changes, which this copy then owes the server too.
  if (stamp || joined) S._ts = Math.max(Date.now(), (base?.ts || 0) + 1, Number(S._ts) || 0)
  // Every copy that enters the store — an edit, a pull, an adoption, a restored backup — has its
  // custom exercises marked as such (#378): one stored without the flag by an older plan import
  // goes out with it on the next push, without a stamp of its own (healCustomEx).
  S.customEx = healCustomEx(S.customEx)
  registerCustom(S.customEx)
  registerExerciseAliases(S.exAliases, S.exShownName)
  const saved = writeCopy(ctx, S, base)
  ctx.meta.set(S, { base, owed: owed || !saved || (!!joined && storedOwed()) })
  if (!saved) saveOwed(ctx, true)
  const moved = workoutMoved(ctx, S)
  ctx.set({ S })
  // A copy that replaces the last one wholesale and keeps an older stamp — adopted from the
  // server — goes to the file at once. Until it does, the file holds the copy it replaced,
  // which looks newer, and a start in between would take that one back (restoreFromMirror).
  if (MOBILE) void nativePersist(ctx, !stamp || moved)
  if (push) sendEdit(ctx)
}

// The running workout moved (a set ticked, added or removed, a workout started or finished): on
// a phone it goes to the file at once rather than after the usual wait. localStorage alone is
// not enough there: the WebView writes it to disk on its own schedule, and an app killed within
// that moment (or iOS ending it in the background before the page's timers run again) lost the
// last set. A value typed into a set is not a move: it waits like any change (#1089).
function workoutMoved(ctx: Ctx, S: State) {
  return MOBILE && workoutShape(ctx.get()?.S?.active) !== workoutShape(S.active)
}

// The copy into localStorage, with what says where it stands. A refused write used to take the
// change with it — Finish looked like it simply did nothing. The copy is kept in memory either way
// and marked as owed to the server (persist), so a signed-in device still gets it there; and it is
// said out loud once, because a change that is not on the device is the one thing the screen cannot
// show on its own. False when it was refused.
function writeCopy(ctx: Ctx, S: State, base: SyncBase | null): boolean {
  try {
    // The marker goes first: a tab that loads the copy in between gets an older base than the
    // copy's, which costs one merge at worst — never a newer one, which would lose data.
    saveMarker(ctx, base)
    localStorage.setItem(KEY, stateJson(S))
    localStorage.setItem(WID_OWNER_KEY, ctx.seenOwner || '')
    const wid = Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
    localStorage.setItem(WID_KEY, wid)
    ctx.seenWid = wid
    ctx.seenOwner = readOwner()
    ctx.toldNoRoom = false
    if (ctx.storeLag) {
      ctx.storeLag = false // the saved copy is this one again
      saveMarker(ctx, base)
    }
    return true
  } catch {
    ctx.storeLag = true
    try {
      localStorage.removeItem(SYNC_KEY)
    } catch {
      /* nothing to take back */
    }
    if (!ctx.toldNoRoom) {
      ctx.toldNoRoom = true
      say(t('This device is out of storage: the change is not saved on it. Signed in, it still goes to the server.'))
    }
    return false
  }
}

// A change on its way to the server. Before boot has pulled, the copy in hand may be older than the
// server's: a push now would carry it with a stale (or no) baseRev. It waits for finishBoot.
function sendEdit(ctx: Ctx) {
  ctx.lastEditAt = serverNow(ctx)
  if (!ctx.get().user) return
  if (ctx.get().ready) pushSoon(ctx)
  else ctx.pushPending = true
}

/** Pushes after a moment without another change. */
export function pushSoon(ctx: Ctx) {
  stopTimer(ctx.pushTm)
  ctx.pushTm = setTimeout(() => void ctx.get().pushState(), 1500)
}
