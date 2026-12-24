import { todayISO, uid } from './format.ts'
import { defaultConfig, isBw, modeOf, MAX_PLANNED_WARMUPS, NOTE_MAX } from './history.ts'
import { isAssisted, isBodyweightEq, isCardio } from './exercises.ts'
import { sessionsFor } from './progression.ts'
import { isWarmupRow } from './workout-model.ts'
import { queueDone, queueOf, queueRemaining } from './queue.ts'
import {
  passAfterRemoval,
  passWithRestored,
  placesBefore,
  refillIfComplete,
  settlePlace,
  startWith
} from './rotation.ts'
import { ownExerciseRest } from './supersetFlow.ts'
import { warmupModeOf, ownRowsOf, ownRowsFromSession, sameOwnRows, hasFixedRows } from './warmup-ramp.ts'
import { isRungRow } from './warmup-snap.ts'
import type { OwnRow } from './warmup-ramp.ts'
import type { Entry, ExCfg, Routine, RoutineSlot, State } from './model.ts'

/** Everything deleteRoutine takes away, for an Undo (routineSnapshot). */
export interface RoutineSnapshot {
  routine: Routine
  index: number
  week: Record<string, number>
  dayPlan: Record<string, string>
  seqAt: number
  queueAt: number
  /** The round of the loop as it stood, for when the removal starts the next one. */
  queue?: State['queue']
  /** The workouts that were there, by id: one that is not was trained after the removal. */
  logged: string[]
  /** Where the running part of the loop started. */
  at?: number | undefined
}
/** One setting a session would change in its routine slot (routineChangesFromEntry). */
export type SlotChange =
  | { key: 'warmupRows'; from: OwnRow[] | null; to: OwnRow[] }
  | { key: 'warmupSets' | 'restSec'; from: number; to: number }
  | { key: 'note'; from: string; to: string }
type EntryRef = Pick<Entry, 'id' | 'rid' | 'sets'> & Partial<Entry>
type Queue = { ids: string[]; [key: string]: unknown }
const queueOfState = (s: Partial<State>): Queue | null => {
  const q = s.queue as { ids?: unknown } | null | undefined
  return q && Array.isArray(q.ids) ? (q as Queue) : null
}
const idsOn = (v: string[] | string | undefined): string[] => ([] as string[]).concat(v ?? [])

/**
 * Create a deep copy of a routine with a new id and a "(Copy)" suffix.
 * All exercises and their configuration are preserved independently.
 */
export function copyRoutine<R extends Pick<Routine, 'id' | 'name'>>(routine: R, suffix: string = 'Copy'): R {
  const copy = structuredClone(routine)
  copy.id = uid()
  // "Push (Copy)" copied again becomes "Push (Copy 2)", not "Push (Copy) (Copy)".
  const esc = suffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp('^(.*) \\(' + esc + '(?: (\\d+))?\\)$').exec(routine.name || '')
  copy.name = m ? m[1] + ' (' + suffix + ' ' + ((Number(m[2]) || 1) + 1) + ')' : routine.name + ' (' + suffix + ')'
  return copy
}

/**
 * Delete a routine and every pointer to it, in place on a store draft. A weekday holds a list of
 * routine ids, so the deleted one is pulled from each day and the key dropped when it empties
 * (never store []); a day that never named it is left exactly as it was. A per-date reschedule
 * (dayPlan) naming it goes too: left behind, the day still counts as overridden and wears a
 * "rescheduled" badge for good with no way to clear it.
 *
 * Plan's swipe, RoutineEdit's button and the Coach's remove-routine all delete through here, so
 * the next thing that learns to point at a routine is cleaned up in one place, not three.
 * When it was the last routine still to do in the loop's round, the next round starts, as it does when
 * that routine is trained: nothing else would, until a workout of the loop is started by hand.
 *
 * Returns the dropped dayPlan entries ({ iso: id }), which the Coach records so a revert can put
 * them back.
 */
export function deleteRoutine(s: State, id: string, today: string = todayISO()): Record<string, string> {
  const round = queueRemaining(s, today).length > 0 ? queueOf(s) : null
  settlePlace(s)
  const before = placesBefore(s, id)
  s.routines = s.routines.filter(r => r.id !== id)
  const week = s.week || {}
  Object.keys(week).forEach(d => {
    const ids = idsOn(week[d])
    if (!ids.includes(id)) return
    const next = ids.filter(rid => rid !== id)
    if (next.length) week[d] = next
    else delete week[d]
  })
  const dropped: Record<string, string> = {}
  const plan = s.dayPlan || {}
  Object.keys(plan).forEach(iso => {
    if (plan[iso] === id) {
      dropped[iso] = id
      delete plan[iso]
    }
  })
  if (before && s.rotation?.at) s.rotation = { ...s.rotation, at: s.rotation.at - before }
  if (round) {
    passAfterRemoval(s, round, today)
    refillIfComplete(s, today)
  }
  return dropped
}

/**
 * Everything deleteRoutine is about to take away, so an Undo can put the routine back where it
 * was (Plan's swipe and minus, v1.3.11): the routine itself and its place in the list, its place
 * on each weekday that holds it, the reschedules that name it, and its places in the saved loop
 * and the live queue. deleteRoutine leaves the last two alone (an id that no longer resolves is
 * skipped where they are read) unless the round is over with it, and a save in between may have
 * dropped it, so they are kept too, with the round itself.
 * Null when there is no such routine.
 */
export function routineSnapshot(S: State, id: string): RoutineSnapshot | null {
  const index = (S.routines || []).findIndex(r => r.id === id)
  if (index < 0) return null
  const week: Record<string, number> = {}
  const sw = S.week || {}
  Object.keys(sw).forEach(d => {
    const at = idsOn(sw[d]).indexOf(id)
    if (at >= 0) week[d] = at
  })
  const dayPlan: Record<string, string> = {}
  const sp = S.dayPlan || {}
  Object.keys(sp).forEach(iso => {
    if (sp[iso] === id) dayPlan[iso] = id
  })
  const seqAt = Array.isArray(S.rotation?.sequence) ? S.rotation.sequence.indexOf(id) : -1
  const queueAt = queueOfState(S)?.ids.indexOf(id) ?? -1
  const round = queueAt < 0 ? {} : { queue: structuredClone(S.queue) }
  return {
    routine: structuredClone(S.routines[index]!),
    index,
    week,
    dayPlan,
    seqAt,
    queueAt,
    at: S.rotation?.at,
    logged: (S.workouts || []).map(w => w.id),
    ...round
  }
}

const putBack = (list: string[], at: number, id: string): string[] => {
  if (list.includes(id)) return list
  const next = list.slice()
  next.splice(Math.min(at, next.length), 0, id)
  return next
}

/**
 * Undo for deleteRoutine, in place on a store draft, from a routineSnapshot taken just before it.
 * Each pointer goes back to its old position, or to the end of a list that has since got
 * shorter; a reschedule only where that date has not been planned again since. False, and nothing
 * changed, when a routine with that id exists again (another device put it back first).
 */
export function restoreRoutine(s: State, snap: RoutineSnapshot | null | undefined): boolean {
  if (!snap?.routine || !Array.isArray(s.routines)) return false
  const id = snap.routine.id
  if (s.routines.some(r => r.id === id)) return false
  s.routines.splice(Math.min(snap.index, s.routines.length), 0, structuredClone(snap.routine))
  if (Object.keys(snap.week).length) s.week = s.week || {}
  const week = s.week || {}
  Object.entries(snap.week).forEach(([d, at]) => {
    week[d] = putBack(idsOn(week[d]), at, id)
  })
  if (Object.keys(snap.dayPlan).length) s.dayPlan = s.dayPlan || {}
  const plan = s.dayPlan || {}
  Object.keys(snap.dayPlan).forEach(iso => {
    if (plan[iso] == null) plan[iso] = id
  })
  if (snap.seqAt >= 0 && Array.isArray(s.rotation?.sequence)) {
    s.rotation = { ...s.rotation, sequence: putBack(s.rotation.sequence, snap.seqAt, id) }
  }
  // Back in front of the running part of the loop, it moves that part down again (deleteRoutine).
  const at = s.rotation?.at
  if (s.rotation && at != null) s.rotation = { ...s.rotation, at: startWith(s, id, at, snap.at) }
  restoreRound(s, snap)
  return true
}

function restoreRound(s: State, snap: RoutineSnapshot): void {
  const q = queueOfState(s)
  if (!q) return
  const was = queueOfState({ queue: snap.queue })
  // The removal started the next round, and nothing is trained in it since: back to the round it ended. What is done in it
  // already was trained ahead, before the removal.
  const known = new Set(snap.logged)
  const since = { ...s, workouts: (s.workouts ?? []).filter(w => !known.has(w.id)) }
  if (was?.rotationId && q.rotationId === was.rotationId && q.since !== was.since && !queueDone(since).length) {
    s.queue = structuredClone(snap.queue)
    if (s.rotation && snap.at != null) s.rotation = { ...s.rotation, at: snap.at }
  } else passWithRestored(s, q, snap.routine.id, snap.queueAt)
}

/**
 * A routine slot with another exercise in it (#110): the machine you planned around is gone, or
 * a variation takes over the lift for a block. The slot keeps its place and what was set up for
 * it — sets, reps, weight, rest, warm-ups, the progression rule, the note, its superset — and only
 * the exercise changes. The old way (remove, add, configure again) lost all of that.
 *
 * Some things cannot come along. A cardio slot is minutes at a speed and a lifting slot is sets
 * of reps at a load, so between the two only the note, the rest and the superset carry over and
 * the rest starts from the new exercise's defaults. A load means something else once the new
 * exercise is bodyweight where the old one was not, or the other way round: 60 kg on a bench is
 * not 60 kg added to a push-up. The same goes for an assistance machine, where the number is
 * help rather than load: 40 kg off a pull-up is not 40 kg on a pulldown. There the weight goes
 * back to 0. The bodyweight, assisted and per-side flags describe the movement, not the
 * prescription, so they are dropped and the new exercise follows its own: a split squat's
 * "per side" would split a back squat's reps into L/R.
 *
 * What is not carried is history. Progress belongs to a routine and an exercise together (#216),
 * so the new exercise starts on its own line — its own sessions in this routine, and until there
 * are any, the slot's numbers — and the old exercise keeps its sessions, ready if it comes back.
 * That is also why the old exercise's weight gives way to the new one's own wherever the new one
 * has been logged (`S`, and the routine `rid` the slot is in): the next session reads a slot
 * weight that differs from the one its last session was planned at as a deliberate edit, and
 * opens there (#275, nextPrescription). An 80 kg barbell bench carried onto dumbbells trained at
 * 30 would open the dumbbells at 80 — and only when the two rep schemes differed, because a
 * plan whose sets and reps match just carries on. With the new exercise's own planned weight in
 * the slot, its history decides either way. One never logged keeps the slot's weight, since
 * there is nothing better to start from.
 *
 * Picking the exercise that is already in the slot replaces nothing, and changes nothing.
 */
// The slot's planned substitutes stay with the slot (lib/routine-backups.ts), less the exercise
// that now fills it: a backup of itself means nothing.
function dropSelfBackup<T extends ExCfg>(out: T): T {
  if (!Array.isArray(out.subs)) {
    delete out.subCfg
    return out
  }
  const subs = out.subs.filter(x => x !== out.id)
  if (subs.length) out.subs = subs
  else delete out.subs
  // A backup's own plan (#978) goes with it: none for the exercise now in the slot.
  if (out.subCfg && typeof out.subCfg === 'object') {
    const left = Object.fromEntries(Object.entries(out.subCfg).filter(([k]) => subs.includes(k)))
    if (Object.keys(left).length) out.subCfg = left
    else delete out.subCfg
  } else delete out.subCfg
  return out
}

export function replaceSlotExercise(
  slot: ExCfg | null | undefined,
  id: string,
  S?: State | null,
  rid?: string | null
): RoutineSlot {
  const old: ExCfg = slot || {}
  if (old.id === id) return { ...old, id }
  if ((modeOf(old) === 'cardio') !== isCardio(id)) {
    const kept = ['sg', 'note', 'restSec', 'restOff', 'subs', 'subCfg'].filter(key => old[key] != null)
    // With the profile: a walk swapped in opens at a round 3 mph where speeds read in mph (cardio-kind.ts).
    return dropSelfBackup({
      id,
      ...defaultConfig(id, undefined, S),
      ...Object.fromEntries(kept.map(key => [key, old[key]]))
    })
  }
  const { id: _replaced, bodyweight: _flag, assisted: _assisted, side: _side, ...carried } = old
  const out: RoutineSlot = dropSelfBackup({ id, ...carried })
  if (isCardio(id)) return out
  if (isBw(old) !== isBodyweightEq(id)) {
    out.weight = 0
    // A rep ceiling belongs to bodyweight work: it adds sets where there is no load to add.
    delete out.repsMax
  }
  if (isAssisted(old) !== isAssisted(id)) out.weight = 0
  // Warm-ups at weights you picked were picked for the other exercise: 100 kg on the bar is no
  // warm-up for dumbbells. This one opens with its own from last time instead (#164).
  if (warmupModeOf(old) === 'own' && hasFixedRows(old)) {
    out.warmup = 'last'
    delete out.warmupRows
  }
  // The session the next prescription will read for this slot (nextPrescription), so the weight
  // put here is the one that session was planned at: the restart rule then sees no edit and
  // holds at what was lifted, or the plan carries on from it. A session saved before plans were
  // stamped has no planned weight, and what was lifted in it is the nearest thing.
  const mode = modeOf(out)
  const last = S
    ? sessionsFor(S, id, out, rid)
        .filter(s => s.mode === mode)
        .at(-1)
    : null
  if (last) out.weight = last.planned?.weight ?? last.weight ?? 0
  return out
}

/** Which of its exercises a routine's `at`th is, for the session entry that is built from it. */
export function placeOf(ex: readonly RoutineSlot[], at: number): Exclude<Entry['place'], undefined> {
  const id = ex[at]?.id
  if (id === undefined) return null
  const same = (slot: RoutineSlot) => slot.id === id
  return { id, nth: ex.slice(0, at).filter(same).length, of: ex.filter(same).length }
}

/** Whether two entries, of the running session now and as it was, are the same exercise of it. */
export const isSameEntry = (a: Partial<Entry> | null | undefined, b: Partial<Entry> | null | undefined): boolean =>
  !!a && !!b && a.id === b.id && a.place?.id === b.place?.id && a.place?.nth === b.place?.nth

/** Puts `slot` at place `at` of the routine while a session runs, whose other exercises keep their place in it. */
export function replaceInRoutine(
  routine: Pick<Routine, 'id' | 'ex'>,
  entries: readonly Entry[] | null | undefined,
  at: number,
  slot: RoutineSlot
): void {
  const was = (entries ?? []).map((_, i) => routineSlotIndex(routine, entries, i))
  routine.ex[at] = slot
  for (const [i, entry] of (entries ?? []).entries()) {
    const place = was[i] ?? -1
    if (place >= 0) entry.place = placeOf(routine.ex, place)
  }
}

/**
 * Where a running session's exercise sits in the routine it was built from, as an index into
 * `routine.ex`, or -1 when it does not sit anywhere: a freestyle exercise, one added from
 * another routine, one swapped for something the routine never had.
 *
 * A session entry keeps the routine it came from (`rid`) and which of its exercises it is (`place`),
 * so a move, or a routine that has the same exercise twice, doesn't confuse them (#573). An entry
 * without a place is from a session that began before there were any: there the match is by position
 * among the twins, the second bench press of the session being the routine's second bench press.
 */
export function routineSlotIndex(
  routine: Pick<Routine, 'id' | 'ex'> | null | undefined,
  entries: readonly (EntryRef | null | undefined)[] | null | undefined,
  idx: number
): number {
  const entry = entries?.[idx]
  if (!entry || !routine || !Array.isArray(routine.ex) || entry.rid !== routine.id) return -1
  const { place } = entry
  // Added today, or swapped for another exercise: the routine may have that one too, elsewhere.
  if (place === null || (place && place.id !== entry.id)) return -1
  const nth =
    place?.nth ??
    (entries ?? []).slice(0, idx).filter(e => e && e.place === undefined && e.rid === routine.id && e.id === entry.id)
      .length
  // The routine was edited since and has one more or fewer of it: which one this was can't be told.
  if (place && place.of !== routine.ex.filter(x => x?.id === entry.id).length) return -1
  let seen = 0
  for (let i = 0; i < routine.ex.length; i++) {
    if (routine.ex[i]?.id === entry.id && seen++ === nth) return i
  }
  return -1
}

// What the exercise config sheet writes into a routine slot that a session can also change: the
// warm-ups added or removed on the exercise, and the rest and the note its settings sheet edits.
// A key that does not apply to the exercise is left out, so it can never overwrite the slot's own:
// a cardio interval has no warm-ups, and rest-pause builds its own warm-up row (ExConfig hides
// the stepper for both).
// A rest reads as one number: its own seconds, 0 for the default, and -1 for "No timer" (restOff).
const restOf = (x: ExCfg | null | undefined): number => {
  const own = ownExerciseRest(x)
  return own === 0 ? -1 : own || 0
}

function setupOf(
  entry: EntryRef,
  slot: RoutineSlot,
  floor: number
): { restSec: number; note: string; warmupRows?: OwnRow[]; warmupSets?: number } {
  const target: ExCfg = entry.target || {}
  const out: { restSec: number; note: string; warmupRows?: OwnRow[]; warmupSets?: number } = {
    restSec: restOf(target),
    note: String(target.note || '')
      .trim()
      .slice(0, NOTE_MAX)
  }
  if (modeOf({ ...target, id: entry.id }) !== 'cardio' && target.intensifier?.type !== 'restpause') {
    // A slot that chose its warm-ups, or a session whose warm-ups were generated (warmup-ramp.ts),
    // keeps them as a block of rows; only the older ramp-set slots count them.
    const rows = ownWarmupsChange(slot, entry, floor)
    if (rows !== undefined) {
      if (rows) out.warmupRows = rows
    } else out.warmupSets = Math.min(MAX_PLANNED_WARMUPS, (entry.sets || []).filter(isWarmupRow).length)
  }
  return out
}

/** Whether a slot's warm-ups are saved as the weights they are, not as a share of the work weight (#164). */
export const keepsWeights = (slot: ExCfg | null | undefined): boolean =>
  warmupModeOf(slot) === 'last' || (warmupModeOf(slot) === 'own' && hasFixedRows(slot))

/**
 * The block of your own a session's warm-ups would save into its slot (#525), or null when there
 * is nothing new to keep, or undefined for an older ramp-set slot (those keep their count). Only
 * warm-ups you touched count as yours: a generated block left alone is the generator's, and
 * saving it would freeze today's rounding. `force` keeps them anyway ("Keep these warm-ups").
 */
export function ownWarmupsChange(
  slot: ExCfg | null | undefined,
  entry: Pick<Entry, 'sets'> | null | undefined,
  floor: number = 0,
  { force = false }: { force?: boolean } = {}
): OwnRow[] | null | undefined {
  const warm = (entry?.sets || []).filter(isWarmupRow)
  const chose = warmupModeOf(slot)
  if (!force && !chose && !warm.some(isRungRow)) return undefined
  // "Like last time" keeps them by itself: the next session reads this one.
  if (!force && chose === 'last') return null
  const saved = chose === 'own' ? ownRowsOf(slot) : []
  const touched = warm.some(r => r.edited === true) || (chose === 'own' && warm.length !== saved.length)
  if (!force && !touched) return null
  return changedOwnRows(slot, entry, floor, chose === 'own' ? saved : null)
}

// The session's warm-ups as the slot's own, or null when they are what it already saved.
function changedOwnRows(
  slot: ExCfg | null | undefined,
  entry: Pick<Entry, 'sets'> | null | undefined,
  floor: number,
  saved: OwnRow[] | null
): OwnRow[] | null {
  const own = ownRowsFromSession(entry?.sets || [], floor, { fixed: keepsWeights(slot) })
  if (!own) return null
  if (saved && sameOwnRows(saved, own)) return null
  return own
}

/**
 * What a running session's exercise would change in its routine, or null when there is nothing
 * to change: the exercise has no routine slot, or the slot already says what the session did.
 * `changes` are `{ key, from, to }` for `warmupSets`, `restSec` and `note`.
 *
 * Warm-ups added in a session used to last that session only, and so did anything edited on the
 * exercise's settings sheet from inside it (Progression settings opens the same sheet the routine
 * editor does). Sets, reps and weight are not offered: the progression engine moves those every
 * session, and the routine is the plan it reads them against.
 */
export function routineChangesFromEntry(
  routine: Pick<Routine, 'id' | 'ex'> | null | undefined,
  entries: readonly (EntryRef | null | undefined)[] | null | undefined,
  idx: number,
  floor: number = 0
): { at: number; changes: SlotChange[] } | null {
  const at = routineSlotIndex(routine, entries, idx)
  const slot = routine?.ex[at]
  const entry = entries?.[idx]
  if (at < 0 || !slot || !entry) return null
  const now = setupOf(entry, slot, floor)
  const changes: SlotChange[] = []
  if (now.warmupRows)
    changes.push({ key: 'warmupRows', from: warmupModeOf(slot) === 'own' ? ownRowsOf(slot) : null, to: now.warmupRows })
  if (now.warmupSets !== undefined) {
    const from = Math.max(0, Math.round(Number(slot.warmupSets)) || 0)
    if (from !== now.warmupSets) changes.push({ key: 'warmupSets', from, to: now.warmupSets })
  }
  {
    const from = restOf(slot)
    if (from !== now.restSec) changes.push({ key: 'restSec', from, to: now.restSec })
  }
  {
    const from = String(slot.note || '').trim()
    if (from !== now.note) changes.push({ key: 'note', from, to: now.note })
  }
  return changes.length ? { at, changes } : null
}

/**
 * Write those changes into the routine, in place on a store draft, the way the config sheet
 * does: a key is only stored when it has a value, so "no warm-ups" removes it instead of leaving
 * a 0 that no plan file ever had. Returns the changes it applied, or null.
 */
export function updateRoutineFromEntry(
  routine: Pick<Routine, 'id' | 'ex'> | null | undefined,
  entries: readonly (EntryRef | null | undefined)[] | null | undefined,
  idx: number,
  floor: number = 0
): SlotChange[] | null {
  const found = routineChangesFromEntry(routine, entries, idx, floor)
  const slot = found && routine?.ex[found.at]
  if (!found || !slot) return null
  for (const ch of found.changes) {
    const { key, to } = ch
    // A block of your own replaces whatever the slot warmed up with before.
    if (ch.key === 'warmupRows') {
      keepOwnWarmups(slot, ch.to)
      continue
    }
    // "No timer" is stored as restOff, never as a negative rest an older app would misread.
    if (key === 'restSec') delete slot.restOff
    if (ch.key === 'restSec' && ch.to < 0) {
      delete slot.restSec
      slot.restOff = true
    } else if (to) (slot as Record<string, unknown>)[key] = to
    else delete slot[key]
  }
  return found.changes
}

/** The slot warms up with `rows` from now on: its own block, the older count gone. */
export function keepOwnWarmups(slot: ExCfg, rows: OwnRow[]): void {
  slot.warmup = 'own'
  slot.warmupRows = rows
  delete slot.warmupSets
}
