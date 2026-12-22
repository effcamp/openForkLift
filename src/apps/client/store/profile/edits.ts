import type { State } from '@forklift/core/model'
import { syncGymInventory } from '../../lib/gym-inventory.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { deleteEditedWorkout, saveWorkoutEdit } from '../../lib/session-edit.ts'
import { AUTO_BACKUP_SOON_MS, gainedWorkoutMedia } from './backups.ts'
import { type Ctx } from './context.ts'
import { clone } from './defaults.ts'
import { draftOf } from './draft.ts'
import { persist, stopTimer } from './saving.ts'
import { stampChange } from '@forklift/core/sync-merge'

// Mutate a draft of S via producer fn, then persist + schedule sync. Every routine the change
// touched carries the time of it, for a conflict to keep the version edited last.
export function update(ctx: Ctx, mut: (S: State) => void, push = true) {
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
