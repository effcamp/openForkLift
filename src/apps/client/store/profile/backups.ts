// Settings, Data & backup: a backup file brought in, and everything reset. Both are edits like any other, of now: what they
// change waits in the lists (lib/edit-list.ts) with the save, whether or not there is a connection.
import { recordsIn, type Local } from '../../lib/edit-list.ts'
import { mediaStore } from '../../lib/media-store.ts'
import { MOBILE, writeAutoBackup } from '../../lib/mobile.ts'
import { NOTHING, addTo, daysInMode, withRecords } from './adding.ts'
import { type Ctx } from './context.ts'
import { DEF, asState, clone, freshState } from './defaults.ts'
import { syncOrSay } from './exchange.ts'
import { inPlaceOf } from './in-unit.ts'
import { dropUnread, listsOf, loadRecs, serverNow } from './records.ts'
import { persist, sendEdit } from './saving.ts'
import { BACKUP_VERSION } from './set-aside.ts'
import type { ImportConflict } from './types.ts'
import { sanitizeAccent } from '@forklift/core/accent'
import { applyExerciseMerges } from '@forklift/core/exercise-merge'
import { type State, type Workout } from '@forklift/core/model'
import { sameWorkout } from '@forklift/core/workout-date'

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

// Settings → Reset everything: a new profile. What was here is deleted by that, and what the server has from before it
// and this device has not heard of goes as it comes in (Recs.reset, exchange.ts), also after a restart.
export function resetEverything(ctx: Ctx) {
  const { S, user } = ctx.get()
  // Of an account whose sign-in is not decided yet it is the profile that is meant, not only the copy here.
  const r = user ? loadRecs(ctx) : listsOf(ctx)
  if (r) r.reset = serverNow(ctx)
  persist(ctx, inPlaceOf(S, freshState()))
  dropUnread(ctx)
}

const workoutsOf = (S: Partial<State> | null | undefined) =>
  (Array.isArray(S?.workouts) ? S.workouts : []).filter((w): w is Workout => !!w)
/** A day has one weigh-in, whatever it is called by now. */
const nameOf = ({ kind, id }: Local) =>
  kind + ':' + (kind === 'weigh_in' || kind === 'measurement' ? id.split('|')[0] : id)

/** How long the question of an import waits for the server. After that it is asked without. */
const ASK_MS = 10_000

async function inStepNow(ctx: Ctx): Promise<boolean> {
  // One under way may have asked before now.
  while (ctx.syncing) await ctx.syncing
  return !(await syncOrSay(ctx))
}

/** Before a backup is imported (Settings → Import): how many workouts the profile has that the backup has not, for the
    question. The server is asked first, so that this copy is all there is; `heard` false: it could not be. */
export async function importConflict(ctx: Ctx, backup: Partial<State> | null | undefined): Promise<ImportConflict> {
  let heard = false
  if (ctx.get().user && !ctx.adoptHold) {
    heard = await Promise.race([inStepNow(ctx), new Promise<false>(no => setTimeout(() => no(false), ASK_MS))])
  }
  const { S, user } = ctx.get()
  // Each stands for one: of two with one id here, the backup may have the one.
  const inBackup = [...workoutsOf(backup)]
  const isIn = (w: Workout) => {
    const at = inBackup.findIndex(b => sameWorkout(b, w))
    if (at >= 0) inBackup.splice(at, 1)
    return at >= 0
  }
  return {
    workouts: workoutsOf(S).filter(w => !isIn(w)).length,
    account: !!user,
    heard,
    known: new Set([...recordsIn(S, NOTHING).values()].map(nameOf))
  }
}

/** The weigh-ins and measurements of a backup, each as another version of the one that is here of its day. By the time
    in it, it would be a record of its own beside that. */
function onItsDay(field: 'bodyweight' | 'measurements', file: State, S: State): void {
  const listOf = (from: State) =>
    Array.isArray(from[field]) ? (from[field] as (Record<string, unknown> | null)[]) : []
  const here = new Map(listOf(S).map(x => [x?.d, x]))
  if (listOf(file).length)
    Object.assign(file, {
      [field]: listOf(file).map(x => {
        const mine = x && here.get(x.d)
        if (!mine || field === 'measurements') return mine ? { ...x, t: mine.t } : x
        // One from before a day had readings tells by it when it was: that stays.
        return Array.isArray(x.ins) ? timedAs(x, Number(mine.t)) : x
      })
    })
}

/** A day of weigh-ins with `t` as its time, and those of its readings moved along. A day that says another time than they do
    looks like an edit of an old version of the app (core/weigh-ins.ts absorbLegacyEdit). */
function timedAs(day: Record<string, unknown>, t: number): Record<string, unknown> {
  const by = t - Number(day.t)
  if (!(t > 0) || !by) return day
  const moved = (at: unknown) => (Number(at) > 0 ? Number(at) + by : at)
  const ins = (day.ins as (Record<string, unknown> | null)[]).map(r => r && { ...r, t: moved(r.t) })
  const gone = day.gone && Object.fromEntries(Object.entries(day.gone).map(([id, at]) => [id, moved(at)]))
  return { ...day, t, ins, ...(gone ? { gone } : {}) }
}

/** A backup in the place of this copy, or, with `merge`, what only it has added to this one. `asked`: the question that was
    answered. What came in since was not named in it, and stays. */
export function importBackup(
  ctx: Ctx,
  backup: Partial<State>,
  { merge = false, asked }: { merge?: boolean; asked?: ImportConflict } = {}
) {
  const { S } = ctx.get()
  const file = inPlaceOf(S, asState(sanitizeAccent(Object.assign(clone(DEF), backup))))
  if (merge) {
    // An exercise that was merged into another one here since is that one in the backup as well.
    const from = clone({
      ...file,
      exMerged: { ...(file.exMerged as object | undefined), ...(S.exMerged as object | undefined) }
    })
    applyExerciseMerges(from)
    from.active = goesOn(file, [S, file])
    // What the server could not be asked about may have it in a later version: there, that one stands.
    addTo(ctx, from, { why: BACKUP_VERSION, now: asked?.heard, backup: backup.unit === 'lb' ? 'lb' : 'kg' })
    // And one that was merged into another in the backup is that one here as well.
    const next = clone(ctx.get().S)
    applyExerciseMerges(next)
    persist(ctx, next)
    sendEdit(ctx)
    return
  }
  onItsDay('bodyweight', file, S)
  onItsDay('measurements', file, S)
  const inFile = new Set([...recordsIn(file, NOTHING).values()].map(nameOf))
  const isNew = (l: Local) => !!asked && !asked.known.has(nameOf(l)) && !inFile.has(nameOf(l))
  const since = [...recordsIn(S, NOTHING).values()].filter(isNew)
  const next = daysInMode(withRecords(file, since))
  // A workout that runs here goes on, whatever is imported: it is on this device only.
  next.active = S.active ?? goesOn(file, [next])
  persist(ctx, next)
  dropUnread(ctx)
}

/** The workout that ran as the backup was made, unless it is finished by now: it would be in the history twice. */
const goesOn = ({ active }: State, copies: State[]) =>
  active && !copies.some(S => workoutsOf(S).some(w => sameWorkout(w, active))) ? active : null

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
