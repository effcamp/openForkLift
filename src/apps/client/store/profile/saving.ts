import { MOBILE } from '../../lib/mobile.ts'
import { stateJson } from '../../lib/state-json.ts'
import { type Ctx } from './context.ts'
import { metaOf, saveOwed } from './owed.ts'
import { nativePersist } from './phone-file.ts'
import { giveRoom, noteChange, otherCopy, saveRecs } from './records.ts'
import { KEY, WID_KEY, newWid } from './storage.ts'
import type { Timer } from './types.ts'
import { registerExerciseAliases } from '@forklift/core/exercise-aliases'
import { healCustomEx, registerCustom } from '@forklift/core/exercises'
import { type State, type Workout } from '@forklift/core/model'

// What moves a running workout (persist): it starts or ends, an exercise or a set comes or goes, a
// set or one side of it is ticked, an exercise is skipped. Weights, reps and the rest of what is typed are left out.
export function workoutShape(a: Workout | null | undefined) {
  return a
    ? JSON.stringify([
        a.id,
        a.start,
        (a.entries || []).map(e => [
          e.id,
          (e.sets || []).map(x => [!!x.done, !!x.sides?.L?.done, !!x.sides?.R?.done]),
          !!e.skipped
        ])
      ])
    : null
}

export function stopTimer(tm: Timer | null) {
  if (tm != null) clearTimeout(tm)
}

export function live(ctx: Ctx) {
  return ctx.sandbox ? ctx.sandbox.real : ctx.get().S
}

// `_ts` is when this device last changed the data; the entry stamps the merges of two copies
// read (core/sync-merge.ts) build on it. A copy merely adopted from the server or the file mirror
// keeps the stamp it came with: re-stamping a read would make an unchanged copy look newer than
// a real change made on another device. A change is never stamped before the copy it builds on.
//
// `edit`: what differs from the copy it replaces was changed here, now (lib/edit-times.ts), and not
// brought by a pull.
export function persist(ctx: Ctx, S: State, push = true, stamp = true, edit = stamp) {
  if (ctx.sandbox) {
    ctx.set({ S })
    return
  }
  const { owed } = metaOf(ctx) // the copy being replaced; the new one owes what it owed
  const prev = ctx.get()?.S
  if (stamp) S._ts = Math.max(Date.now(), Number(S._ts) || 0)
  // Every copy that enters the store — an edit, a pull, an adoption, a restored backup — has its
  // custom exercises marked as such (#378): one stored without the flag by an older plan import
  // goes out with it on the next push, without a stamp of its own (healCustomEx).
  S.customEx = healCustomEx(S.customEx)
  registerCustom(S.customEx)
  registerExerciseAliases(S.exAliases, S.exShownName)
  const inPlace = otherCopy(ctx)
  const saved = writeCopy(ctx, S, edit)
  if (inPlace && saved && ctx.recs) saveRecs(ctx) // what was beside that one goes with it
  ctx.meta.set(S, { owed: owed || !saved })
  if (!saved) saveOwed(ctx, true)
  const moved = workoutMoved(ctx, S)
  ctx.set({ S })
  if (edit && prev) noteChange(ctx, prev, S)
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
// and marked as owed to the server (persist), so a signed-in device still gets it there. False when
// it was refused. In a browser that is said on the screen; a phone has its file, which says it
// (saveMirror).
function writeCopy(ctx: Ctx, S: State, edit: boolean): boolean {
  if (storeCopy(ctx, S) || (edit && storeInRoomOfRecords(ctx, S))) {
    ctx.storeLag = false // the saved copy is this one again
    if (!MOBILE) tellUnsaved(ctx, false)
    return true
  }
  ctx.storeLag = true
  if (!MOBILE) tellUnsaved(ctx, true)
  return false
}

/** The newest changes are only in memory, or no longer: a line on every screen until a save works again
    (components/SyncBanner.tsx). */
export function tellUnsaved(ctx: Ctx, unsaved: boolean) {
  if (ctx.get().unsaved !== unsaved) ctx.set({ unsaved })
}

function storeCopy(ctx: Ctx, S: State): boolean {
  try {
    localStorage.setItem(KEY, stateJson(S))
    const wid = newWid()
    localStorage.setItem(WID_KEY, wid)
    ctx.wid = wid
    return true
  } catch {
    return false
  }
}

// Only for an edit made here, which is nowhere else yet: what a pull brought comes again.
function storeInRoomOfRecords(ctx: Ctx, S: State): boolean {
  try {
    const undo = giveRoom(ctx)
    if (!undo) return false
    if (storeCopy(ctx, S)) return true
    undo()
  } catch {
    /* storage blocked */
  }
  return false
}

// A change on its way to the server. Before boot has pulled, the copy in hand may be older than the
// server's: a push now would send changes on records it has not seen. It waits for finishBoot.
function sendEdit(ctx: Ctx) {
  if (!ctx.get().user) return
  if (ctx.get().ready) pushSoon(ctx)
  else ctx.pushPending = true
}

/** Pushes after a moment without another change. */
export function pushSoon(ctx: Ctx) {
  stopTimer(ctx.pushTm)
  ctx.pushTm = setTimeout(() => void ctx.get().pushState(), 1500)
}
