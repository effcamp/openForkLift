// The floating coach week (`S.queue`): the week's sessions are an ordered list, and the first
// one not done yet is "today's session" on whatever day you next train. No weekday is attached
// to any of them — the weekday model (`S.week` / `S.dayPlan`) stays for the routines you plan
// yourself, and effectiveRoutineIds (history.ts) puts the two side by side.
//
//   S.queue = null | {
//     ids:      string[]      routine ids in slot order = the week's sessions
//     since:    number        ms epoch of the apply; a workout STARTED at/after it is this week's
//     startsOn: 'YYYY-MM-DD'  local date the queue becomes active (the planner's calendar-week rule)
//     label:    string        the week's name, e.g. 'US W1'
//     strict?:  true        only a workout STARTED at/after `since` counts; the dated name clause of
//                           the DONE RULE is off. Plan's "Start new pass" sets it: the new pass
//                           starts at that moment, and a session logged earlier the same day was
//                           the old pass's, whatever its name says.
//     rotationId?: string   set only by the in-app rotation editor (rotation.ts): this pass
//                           is managed here and refills itself when complete. A planner's queue
//                           omits it and is never rewritten by the app.
//     from?: {id: ms}       only on a part of such a loop: the clock of the DONE RULE per routine,
//                           `since` for one it does not name (rotation.ts, "TRAINED AHEAD").
//   }
//
// The app writes `S.queue` itself only for the in-app rotation feature (rotation.ts, marked
// by `rotationId`); otherwise a planner does — any API client that PUTs state with a queue (a
// coaching agent, a script). null = the weekday model alone.
//
// PINS — a session can be given a day. The day sheet writes the per-date override that already
// exists (`S.dayPlan[iso] = <queue routine id>`); nothing new is stored. A pin re-dates the
// session: on its day it is the day's session (the weekday's own routines ride along, as on any
// queue day — effectiveRoutineIds in history.ts), on every other day from today on the floating
// rule skips it, and once it is done — on its day or early — the pin is fulfilled and reads as no
// override. A pin on a past date is stale: the session floats again. A pin dated today or later
// on a session the pass already counts done is not fulfilled by that alone: the day trains what
// was picked for it, unless that routine was trained in the pin's own calendar week (the
// profile's week start), on or before its day. Such a pin is not an active pin for the floating
// rule (the pass has nothing left of it to skip); it is read through pinState with the pin's date.
// In this app's own loop a day set by hand has a note of when it was planned, and the log since then says
// whether it is done (day-plans.ts): trained on the day, or in the days before it. That holds for every
// routine of the loop, also one of another part. Without the note the rule above reads it.
// Pins change which session is NEXT, never what counts as DONE, so weekTally, the reminders'
// tally and whatever a planner reads back are untouched.
//
// DONE RULE — the server's reminders read it here too (src/services/api/reminders.ts), and a planner
// has to mirror it, so nobody disagrees about which session is next: a session is done when any FINISHED workout on that routine exists after the week was applied. Missed sets are
// the planner's business. `S.active` is not in `S.workouts`, so a session in progress never
// counts. The name clause is for a "past workout" logged with an early clock: its start predates
// `since`, but it is dated inside the week (on or after `startsOn`) and its name — a merged
// session reads 'US W1 D1 + Core' — says which routines were done. The date bound matters: a
// planner may reuse its routine ids and names every week (W1 again after a restart), so a
// workout from a past week that happens to carry this week's name must never count. `since` is
// a clock only while it is positive: 0 is no apply time at all, and every workout ever logged
// would start after it. And the name clause stops at today: a workout dated later has not
// happened yet. Only a workout the time clause did not count gets this far, so in practice that
// is one an API client wrote, or the one that closed the previous rotation pass on a device whose
// calendar runs ahead (rotation.ts steps the new pass's `since` past it). queueDone,
// queueRemaining and pinState take `today`, the clock by default, and the readers that are
// handed a `today` pass it down, so a caller asking about another day gets that day's answer:
// the reminder builder asks each coming date as if it were today (lib/mobile.ts).

import { todayISO, weekKey, weekStartOf } from './format.ts'
import { dayOf, isInstant } from './time.ts'
import { textOf } from './text.ts'
import type { Queue, State, Workout } from './model.ts'
import { donePlans, plannedSince } from './day-plans.ts'

export type { Queue }
/** A queue as queueOf reads it: deduplicated, with a start day. */
export interface LiveQueue extends Queue {
  startsOn: string
}
/** What the queue reads of the profile. */
export type QueueState = Pick<
  State,
  'workouts' | 'routines' | 'week' | 'dayPlan' | 'planSince' | 'weekStart' | 'rotation'
> & {
  queue?: unknown
}
/** One session of the pass (queueView). */
export interface QueueItem {
  id: string
  name: string
  state: 'done' | 'next' | 'pinned' | 'later'
  on?: string
}
/** Where the pass stands (queueView). */
export interface QueueRow {
  label: string
  items: QueueItem[]
  remaining: string[]
  complete: boolean
  startsOn: string
  waiting: boolean
}
type QueueWorkout = Pick<Workout, 'd' | 'start' | 'name' | 'routineIds' | 'routineId'>

const routineIdsOf = (w: QueueWorkout): string[] =>
  Array.isArray(w.routineIds) ? w.routineIds : w.routineId ? [w.routineId] : []
// Does this workout's name name this routine? A combined session joins its routines' names with
// ' + ' (session-merge.ts), but a routine can itself be NAMED 'Push + Pull', and then splitting
// the name cannot tell 'Push + Pull + Core' from 'Push', 'Pull', 'Core'. So the name is looked
// for at a ' + ' boundary instead: whole, first, last or in the middle.
const namesRoutine = (w: QueueWorkout, name: string | undefined): boolean => {
  if (!name) return false
  const n = textOf(w.name || '')
  return n === name || n.startsWith(name + ' + ') || n.endsWith(' + ' + name) || n.includes(' + ' + name + ' + ')
}

// Tolerant reader: whole-state sync is last-writer-wins, so a half-written or older-shaped
// queue can arrive from another client. A bad shape reads as "no queue" rather than taking
// Home down with it. A session whose routine no longer exists (deleted in the editor — a
// planner's queue is never rewritten by the app; a rotation-managed one is, by rotation.ts)
// is dropped from the week: it could never be started or logged,
// and keeping it would pin the whole week on it; a queue left with no session at all reads as
// no queue. A missing startsOn means active since the day of the apply; with no apply time
// either there is no week to date, and that reads as no queue too. Dating it from 0 put the week
// in 1970, where every workout ever logged is inside it, so it read as finished on arrival.
export const queueOf = (S: QueueState | null | undefined): LiveQueue | null => {
  const raw = S?.queue
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { ids?: unknown }).ids)) return null
  const q = raw as Queue
  // A strict pass counts by its clock alone (the name clause is off), so without a positive
  // `since` it could never count a session: unreadable, not a week stuck on its first one.
  if (q.strict === true && !((q.since ?? 0) > 0)) return null
  const routines = Array.isArray(S?.routines) ? S.routines : []
  // First valid occurrence of each id: a queue is a set of sessions, and a repeated id would
  // otherwise show twice on Lift and count twice in the week's tally. The persisted
  // payload is never rewritten — normalizing is a read, not a migration.
  // Sets, not a list walked inside a list: the server asks this of whatever the records hold.
  const known = new Set(routines.map(r => r.id))
  const ids = [...new Set(q.ids.filter(id => known.has(id)))]
  if (!ids.length) return null
  const since = q.since ?? 0
  const startsOn = typeof q.startsOn === 'string' ? q.startsOn : since > 0 && isInstant(since) ? dayOf(since) : null
  if (!startsOn) return null
  return { ...q, ids, startsOn }
}

/** Since when a workout counts for the routine `id` in this pass, by the clock. */
export const countsSince = (q: Queue, id: string): number => {
  const own = q.from?.[id]
  return typeof own === 'number' && own > 0 ? own : (q.since ?? 0)
}

/** Whether the pass is one this app manages: a part of the profile's own loop (rotation.ts, OWNERSHIP). */
export const isOwnPass = (S: { rotation?: State['rotation'] } | null | undefined, q: Queue | null): boolean =>
  !!q?.rotationId && q.rotationId === S?.rotation?.id

/**
 * The routines of the profile's own loop while it runs, those of its other parts too; none for a planner's week or without
 * a loop. They come in the loop's order, so a fixed weekday saved from before it does not name them. The weekdays stay
 * saved: with the loop off this is empty and they are the plan again.
 */
export function runningLoopIds(S: QueueState): ReadonlySet<string> {
  const q = queueOf(S)
  if (!q || !isOwnPass(S, q)) return new Set()
  const seq = S.rotation?.sequence
  return new Set([...q.ids, ...(Array.isArray(seq) ? seq : [])])
}

// The DONE RULE for one workout and one session, as of `today` — `isDone` asks it across the log.
const countsFor = (S: QueueState, q: LiveQueue, w: QueueWorkout, id: string, today: string): boolean =>
  routineIdsOf(w).includes(id) &&
  ((countsSince(q, id) > 0 && (w.start ?? 0) >= countsSince(q, id)) ||
    (q.strict !== true &&
      textOf(w.d || '') >= q.startsOn &&
      textOf(w.d || '') <= today &&
      namesRoutine(w, S.routines.find(r => r.id === id)?.name)))
const isDone = (S: QueueState, q: LiveQueue, id: string, today: string): boolean =>
  S.workouts.some(w => countsFor(S, q, w, id, today))

/** The week's sessions already done as of `today`, in slot order. `[]` without a queue. */
export function queueDone(S: QueueState, today: string = todayISO()): string[] {
  const q = queueOf(S)
  return q ? q.ids.filter(id => isDone(S, q, id, today)) : []
}

/** The sessions still to do as of `today`, in slot order — the first is the next one. `[]` without a queue. */
export function queueRemaining(S: QueueState, today: string = todayISO()): string[] {
  const q = queueOf(S)
  return q ? q.ids.filter(id => !isDone(S, q, id, today)) : []
}

/**
 * The queue's answer for a date: the next undone session, on exactly one day — today, or
 * `startsOn` while that is still ahead (Home's "next week is waiting"). Every other date gets
 * null, so the calendar and the reminders do not paint the same session onto every day.
 * Dates are compared as ISO strings; `today` is passed in so callers and tests agree on it.
 */
export function queueNext(S: QueueState, iso: string, today: string): string | null {
  const q = queueOf(S)
  if (!q) return null
  // The one date the queue answers for is known before any workout is looked at — the calendar
  // asks for thirty dates in a row, so the done-scan runs only for the one that can match.
  const on = today > q.startsOn ? today : q.startsOn
  if (iso !== on) return null
  return nextOn(S, queueRemaining(S, today), on, today)
}

/** Active pins, `[{ iso, id }]`: dayPlan entries naming a session still to do, dated today or later and not done early. */
const activePins = (S: QueueState, remaining: readonly string[], today: string): { iso: string; id: string }[] =>
  Object.entries(S.dayPlan ?? {})
    .filter(([iso, id]) => iso >= today && remaining.includes(id) && pinState(S, id, today, iso) === 'open')
    .map(([iso, id]) => ({ iso, id }))

/** The queue's session for the date `on`: the one pinned there, else the first undone one not pinned to another day. */
const nextOn = (S: QueueState, remaining: readonly string[], on: string, today: string): string | null => {
  const pins = activePins(S, remaining, today)
  const here = pins.find(p => p.iso === on)
  return here ? here.id : unpinned(remaining, pins)
}
const unpinned = (remaining: readonly string[], pins: readonly { id: string }[]): string | null =>
  remaining.find(id => !pins.some(p => p.id === id)) ?? null

/** The session that comes up on a day nothing is set for: the first undone one that has no day of its own. */
export function floatingNext(S: QueueState, today: string): string | null {
  const remaining = queueRemaining(S, today)
  return unpinned(remaining, activePins(S, remaining, today))
}

/**
 * Is `iso` the day the queue speaks for, with sessions still to do? True even when queueNext is
 * null there because every remaining session is pinned to another day: the planner's weekday
 * pointers stay hidden behind the queue on that day (history.ts) whatever it answers.
 */
export function queueLiveOn(S: QueueState, iso: string, today: string): boolean {
  const q = queueOf(S)
  return !!q && iso === (today > q.startsOn ? today : q.startsOn) && queueRemaining(S, today).length > 0
}

/**
 * What a per-date override pointing at `id` on the date `iso` means for the queue as of `today`:
 * 'open': the day trains the session (a session still to do, skipped elsewhere; or one the pass
 * already did, picked again for a day from today on). 'done': a fulfilled pin, to be read as no
 * override. null: not a queue session (or no queue), the plain override rules apply; of this app's
 * own loop a routine of another part, still to do. Without `iso` a done session's pin is fulfilled, the rule for a pin before today.
 */
export function pinState(
  S: QueueState,
  id: string | null | undefined,
  today: string = todayISO(),
  iso?: string | null
): 'open' | 'done' | null {
  const q = queueOf(S)
  if (!q || !id) return null
  if (iso && iso >= today && isOwnPass(S, q) && plannedSince(S, iso, id) != null) {
    if (donePlans(S, id).has(iso)) return 'done'
    return q.ids.includes(id) ? 'open' : null
  }
  if (!q.ids.includes(id)) return null
  if (!isDone(S, q, id, today)) return 'open'
  if (!iso || iso < today) return 'done'
  // Planned for today or later: fulfilled only by training it in that day's own week, up to the day.
  const from = weekKey(iso, weekStartOf(S))
  return S.workouts.some(w => textOf(w.d || '') >= from && textOf(w.d || '') <= iso && routineIdsOf(w).includes(id))
    ? 'done'
    : 'open'
}

/**
 * Where the pass stands, for Lift's loop and the MCP's week plan, derived once. `items` keep slot order; `state` is
 * 'done', 'next' (the session for the day the queue answers on — pinned there, or the first
 * undone one not pinned to another day — whether or not the queue is active yet), 'pinned'
 * (given another day, carried as `on`; the earliest such day when there are several) or
 * 'later'. `waiting` = the queue is sitting on a future `startsOn`. null without a queue.
 */
export function queueView(S: QueueState, today: string): QueueRow | null {
  const q = queueOf(S)
  if (!q) return null
  const remaining = queueRemaining(S, today)
  const on = today > q.startsOn ? today : q.startsOn
  const next = nextOn(S, remaining, on, today)
  const pins = activePins(S, remaining, today).sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0))
  // A routine the planner has since retired keeps its id as the name — better than a blank chip.
  const nameOf = (id: string): string => S.routines.find(r => r.id === id)?.name ?? id
  return {
    label: q.label || '',
    items: q.ids.map((id): QueueItem => {
      const pin = id !== next && pins.find(p => p.id === id && p.iso !== on)
      return {
        id,
        name: nameOf(id),
        state: !remaining.includes(id) ? 'done' : id === next ? 'next' : pin ? 'pinned' : 'later',
        ...(pin ? { on: pin.iso } : {})
      }
    }),
    remaining,
    complete: remaining.length === 0,
    startsOn: q.startsOn,
    waiting: today < q.startsOn
  }
}

/**
 * The streak card's fraction, `done / planned`, for the week `today` is in. Without a queue it
 * is the calendar week's finished workouts over the weekdays that hold a plan of routines that
 * still exist (a combined day is one day, one workout). With an active queue the coach week is the
 * unit, and your own training counts beside it: `planned` is the queue's sessions plus the
 * weekdays you plan yourself (a weekday whose routines the queue or your own loop covers adds nothing),
 * and `done` is the queue's finished sessions plus this calendar week's workouts on top of them
 * — your own days, freestyle sessions, a redo of a session already done, a queue-routine workout
 * from before the apply. A merged 'US W1 D2 + Core' session counts for both sides: the queue's
 * session through the queue, your Core day as training on top, the two units `planned` added.
 * A queue still ahead of its `startsOn` (queueView's `waiting`) is next week's plan, so until
 * then the card is the calendar-week count alone.
 */
export function weekTally(S: QueueState, today: string): { done: number; planned: number } {
  const ws = weekStartOf(S)
  const week = weekKey(today, ws)
  const thisWeek = S.workouts.filter(w => weekKey(w.d, ws) === week)
  const q0 = queueOf(S)
  const q = q0 && today >= q0.startsOn ? q0 : null
  // A weekday counts as planned only for routines that still exist (a pointer left behind by a
  // deleted routine shows as rest on the strip, and effectiveRoutineIds drops it). "Covered by
  // the queue" is tested against the raw ids: a queue routine deleted mid-week is gone from
  // `q.ids`, but a weekday pointer to it is still not a day you planned yourself.
  const rawIds = (S.queue as Queue | null | undefined)?.ids ?? []
  const unqueued = (id: string): boolean => !(q && rawIds.includes(id))
  const loop = runningLoopIds(S)
  const ownIds = (ids: string[] | string | null | undefined): string[] =>
    ([] as string[]).concat(ids ?? []).filter(id => S.routines.some(r => r.id === id) && unqueued(id) && !loop.has(id))
  const ownDays = Object.values<string[] | string | undefined>(S.week ?? {}).filter(ids => ownIds(ids).length).length
  if (!q) return { done: thisWeek.length, planned: ownDays }
  // The workout that earns each session its credit is the earliest one the DONE RULE accepts
  // (by date, not array position — a backfilled log is not always in order); every other
  // workout this week is training on top, and so is a crediting workout's own half.
  const chrono = (a: QueueWorkout, b: QueueWorkout): number =>
    (a.d || '') < (b.d || '') ? -1 : (a.d || '') > (b.d || '') ? 1 : (a.start || 0) - (b.start || 0)
  const credited = new Set(
    q.ids.map(id => S.workouts.filter(w => countsFor(S, q, w, id, today)).sort(chrono)[0]).filter(Boolean)
  )
  // (a logged workout keeps its credit even if its routine was deleted since — existence only
  // decides what is PLANNED). Training on top stops at `today`, as the DONE RULE's name clause
  // does: a workout dated later this week counts from its own day on, so the card cannot count
  // one the queue still has to do.
  const other = thisWeek.filter(
    w => textOf(w.d || '') <= today && (!credited.has(w) || routineIdsOf(w).some(unqueued))
  ).length
  return { done: queueDone(S, today).length + other, planned: q.ids.length + ownDays }
}
