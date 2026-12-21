import type { State } from '@forklift/core/model'
import { syncGymInventory } from '../../lib/gym-inventory.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { deleteEditedWorkout, saveWorkoutEdit } from '../../lib/session-edit.ts'
import { AUTO_BACKUP_SOON_MS, gainedWorkoutMedia } from './backups.ts'
import { type Ctx } from './context.ts'
import { clone } from './defaults.ts'
import { draftOf } from './draft.ts'
import { noteChange } from './records.ts'
import { syncFromSaved } from './tabs.ts'
import { persist, stopTimer } from './saving.ts'
import { highestStamp, stampChange } from '@forklift/core/sync-merge'
import { convertStateUnit } from '@forklift/core/units'

// Mutate a draft of S via producer fn, then persist + schedule sync. Every routine the change
// touched carries the time of it, for a conflict to keep the version edited last.
export function update(ctx: Ctx, mut: (S: State) => void, push = true) {
  // Made on top of what another tab has saved by now, never on an older copy.
  if (!ctx.handedOver) syncFromSaved(ctx)
  const prev = ctx.get().S
  // Under test, every change proves it left the previous state as it was: the draft shares
  // whatever the producer did not touch, so a write into one of those would change history.
  const prevJson = import.meta.env?.MODE === 'test' ? JSON.stringify(prev) : null
  const draft = draftOf(prev)
  mut(draft.S)
  const S = draft.done()
  // The stamps below write the change's records into these two maps in place (stampDeletions,
  // stampEdits); a draft that never touched them still shares them with the previous state.
  for (const k of ['deleted', 'edited']) if (S[k] && typeof S[k] === 'object' && S[k] === prev[k]) S[k] = clone(S[k])
  // Equipment per gym (#808): the active gym's plates, dumbbells, bars and stacks are kept in
  // step with its profile, whichever side this change (or a sync before it) touched.
  syncGymInventory(S, prev)
  // What the change removed, and which routines, workouts, settings and plan days it touched,
  // each with one time that comes after every stamp the copy already carries: a conflict then
  // keeps a removal and the edit made last, even from a device whose clock runs behind
  // (core/sync-merge.ts stampChange).
  S._ts = stampChange(prev, S, Date.now())
  if (prevJson !== null && JSON.stringify(prev) !== prevJson)
    throw new Error('update(): the previous state was changed in place')
  persist(ctx, S, push)
  // A photo or video added to a workout is a change worth the day's backup too: the one
  // finishing wrote went before the finish screen's pictures (autoBackupNow). Not a removal,
  // nor a workout deleted: the day's copy then still holds what was taken off, as a backup should.
  if (MOBILE && S.autoBackup && gainedWorkoutMedia(prev, S)) {
    stopTimer(ctx.backupTm)
    ctx.backupTm = setTimeout(() => {
      ctx.backupTm = null
      ctx.get().autoBackupNow()
    }, AUTO_BACKUP_SOON_MS)
  }
}

// An edit of a saved workout (lib/session-edit.ts) is saved or dropped like any other change:
// the store's own sync takes it to the server, and a conflict on the way is settled by
// mergeStates like one between two devices. A save that cannot happen throws before anything
// is written, and the editor stays open with the edits.
export function saveHistoryEdit(ctx: Ctx) {
  let saved = null
  ctx.get().update(S => {
    saved = saveWorkoutEdit(S)
  })
  return saved
}

export function discardHistoryEdit(ctx: Ctx) {
  ctx.get().update(S => {
    S.active = null
  })
}

// An edit that took out every set deletes the workout rather than saving it empty.
export function deleteHistoryEdit(ctx: Ctx) {
  let removed = false
  ctx.get().update(S => {
    removed = deleteEditedWorkout(S)
  })
  return removed
}

// Settings → unit. `convert` walks every stored weight into the new unit (core/units.ts); off,
// only the label changes. Either way the choice is stamped (`unitSet`), so a merge with a
// copy still in the old unit brings that copy over rather than mixing the two (core/sync-merge.ts),
// and a conversion goes to the server at once, as an ordinary conditional push: another device
// still logging in the old unit meets it on its very next push, and a copy it pushed first is
// converted before it is merged in.
export function setUnit(ctx: Ctx, to: 'kg' | 'lb', { convert = true }: { convert?: boolean } = {}) {
  if (!ctx.handedOver) syncFromSaved(ctx)
  const S0 = ctx.get().S
  if ((S0.unit || 'kg') === to) return null
  const S = clone(convert ? convertStateUnit(S0, to) : { ...S0, unit: to })
  S.unitSet = { at: Math.max(Date.now(), highestStamp(S0) + 1), convert }
  persist(ctx, S, true, true, false)
  noteChange(ctx, S0, S, { converted: convert })
  return convert && ctx.get().ready ? ctx.get().pushState() : null
}
