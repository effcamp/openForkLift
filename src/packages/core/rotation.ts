// Rotation — the in-app half of the queue (queue.ts).
//
//   S.rotation = null | { id: string, sequence: string[], label: string, at?: number }
//
// REST DAYS AND REPEATS (#536) — the sequence may hold a routine more than once (A→B→C→B→D) and
// 'rest' entries (a day off between two sessions). A pass (S.queue) is still a SET of sessions,
// done by routine id (queue.ts, which this never touches), so
// such a loop runs as SEGMENTS: from `at`, the sessions up to the next rest or the next routine
// already in the segment. A, B, C, rest, B, D runs as the pass [A, B, C], then one day off, then
// [B, D]. `at` is where the running segment starts in the sequence. A rest day is a pass that
// starts later: the next segment's startsOn is pushed back one day per 'rest' after the one that
// just finished, and until then the loop shows nothing for the day (queueView's `waiting`).
// A sequence with neither (every loop made before #536) is SIMPLE and runs exactly as it always
// did: one pass of all its routines, rotated after the session that closed it.
//
// `S.rotation` is a DEFINITION, never a live queue: what the calendar, the reminders and the MCP
// resolve is always `S.queue`. `scheduleModeOf` is Home/Plan's own display choice: a live queue
// always wins regardless of `S.scheduleMode` (an external writer never has to know the flag
// exists), and the flag itself exists only to hold Rotation selected — weekday grid hidden, both
// screens showing the rotation editor — from the moment it is chosen through to the first
// routine being added, since there is no queue yet at that point to derive anything from.
//
// TRAINED AHEAD (#586) — training is not always in the loop's order: with [A, B] running, C of the
// part after it may be the one you do on Saturday. A pass only knows its own sessions, so that C is
// remembered by the clock: `S.queue.from` says since when a workout counts for each routine of the
// loop. Closing a part starts the clock of its own routines anew and leaves the others' running, so C
// is ticked already when its part comes up, and a part that is all ticked is passed over. Its rest day
// goes with it: the day off that is given is the one after the part that just closed.
//
// EDITS KEEP THE PLACE (#586) — `at` is a place in the sequence, so an edit in front of it moves it
// along (placeAfterEdit): what was behind the running part stays behind it, and the rest is still to come.
//
// OWNERSHIP — `S.queue.rotationId === S.rotation.id` marks a pass this app manages: only such a
// pass refills itself when it completes. A planner's queue omits `rotationId`, so it completes
// and waits for its writer; saving it from Plan's editor adopts it (stamps the id) and opts it
// into refill from that point on. The token also stops a stale saved rotation from reclaiming
// somebody else's queue that happens to hold the same routine ids.
//
// THE ONE-DAY BOUNDARY — a new pass created by a completion starts the day AFTER the workout
// that closed the old one. The done rule (queue.ts) credits a workout dated on or after
// `startsOn` whose name matches the routine even when its `start` predates `since` — the
// fallback for an early or unreliable clock. Without the boundary the session that finished the
// old pass would immediately tick an item of the new one.

import type { Rotation, State, Workout } from './model.ts'
import { todayISO, uid } from './format.ts'
import {
  countsSince,
  isOwnPass,
  queueOf,
  queueView,
  queueDone,
  type LiveQueue,
  type Queue,
  type QueueState
} from './queue.ts'
import { addDays, isDay } from './time.ts'
import { donePlans, dropNotes } from './day-plans.ts'

/** What the rotation reads and writes of the profile. */
export type RotationState = QueueState & Partial<Pick<State, 'rotation' | 'scheduleMode' | 'active'>>
type RotWorkout = Pick<Workout, 'routineIds' | 'routineId'> & Partial<Pick<Workout, 'id' | 'd' | 'start' | 'backfill'>>
/** One run of a loop between rests or repeats (segmentAt). */
export interface Segment {
  start: number
  ids: string[]
  rest: number
  next: number
}

const routineIdsOf = (w: RotWorkout | null | undefined): string[] =>
  Array.isArray(w?.routineIds) ? w.routineIds : w?.routineId ? [w.routineId] : []
const dayAfter = (day: string): string => addDays(day, 1)

/** 'rotation' while a usable live queue exists, or once chosen with nothing built yet (S.scheduleMode). */
export const scheduleModeOf = (S: RotationState | null | undefined): 'rotation' | 'week' =>
  queueOf(S) || S?.scheduleMode === 'rotation' ? 'rotation' : 'week'

/** A queue payload arrived but is unusable (malformed, duplicate-only, all-deleted): Week + a fix-up in Plan. */
export const queueRecovery = (S: RotationState | null | undefined): boolean => S?.queue != null && !queueOf(S)

/** The saved sequence's routines that still exist, first occurrence of each — the ids a new pass gets. */
export const rotationIds = (S: RotationState | null | undefined): string[] => {
  const seq = Array.isArray(S?.rotation?.sequence) ? S.rotation.sequence : []
  const routines = Array.isArray(S?.routines) ? S.routines : []
  return seq.filter((id, i) => seq.indexOf(id) === i && routines.some(r => r.id === id))
}

const newPass = (ids: string[], label: string, rotationId: string, startsOn: string, since: number): LiveQueue => ({
  ids,
  since,
  startsOn,
  label,
  rotationId
})

export const REST = 'rest'

/**
 * The saved sequence as the loop runs it (#536): routines that still exist, repeats kept, and
 * 'rest' entries. Rests are never first in a run of the loop that has no session at all.
 */
export const sequenceOf = (S: RotationState | null | undefined): string[] => {
  const seq = Array.isArray(S?.rotation?.sequence) ? S.rotation.sequence : []
  const routines = Array.isArray(S?.routines) ? S.routines : []
  const out = seq.filter(id => id === REST || routines.some(r => r.id === id))
  return out.some(id => id !== REST) ? out : []
}

/** A loop with no rest day and no routine twice: one pass of all of it, as before #536. */
export const isSimpleSequence = (seq: readonly string[]): boolean =>
  !seq.includes(REST) && seq.every((id, i) => seq.indexOf(id) === i)

/**
 * The segment of `seq` that starts at `at` (skipping rests there): `{ start, ids, rest, next }`.
 * `ids` runs to the next rest, the next routine already in it, or the end of the sequence; `rest`
 * is how many rest days follow it (round the end of the sequence too); `next` is where the next
 * segment starts. Null for a sequence without a session.
 */
export function segmentAt(seq: readonly string[], at: number | undefined = 0): Segment | null {
  const n = seq.length
  if (!n || !seq.some(id => id !== REST)) return null
  let start = Number.isInteger(at) && at >= 0 && at < n ? at : 0
  while (seq[start] === REST) start = (start + 1) % n
  const ids: string[] = []
  let i = start
  for (let id = seq[i]; i < n && id != null && id !== REST && !ids.includes(id); id = seq[++i]) ids.push(id)
  let rest = 0,
    k = i % n
  for (let c = 0; c < n && seq[k] === REST; c++) {
    rest++
    k = (k + 1) % n
  }
  return { start, ids, rest, next: k }
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i])

/**
 * Where the running part of a loop with rest days or repeats starts: `at`, unless the pass is another part of the loop.
 * Two devices that each trained can leave the place of the one with the pass of the other, since the two are synced apart;
 * then the pass says where the loop stands. A pass that is no part of the loop leaves `at`.
 */
export function placeOfPass(s: RotationState): number {
  const at = s.rotation?.at ?? 0
  const q = queueOf(s)
  const seq = sequenceOf(s)
  if (!q || !isOwnPass(s, q) || isSimpleSequence(seq)) return at
  const places = seq.map((_, i) => (at + i) % seq.length).filter(i => seq[i] !== REST)
  return places.find(i => sameIds(segmentAt(seq, i)?.ids ?? [], q.ids)) ?? at
}

/** Puts `at` right where it is not the place of the running part (placeOfPass). */
export function settlePlace(s: RotationState): void {
  const at = placeOfPass(s)
  if (s.rotation && (s.rotation.at ?? 0) !== at) s.rotation = { ...s.rotation, at }
}

/** Workouts that could have credited `q`'s pass: on one of its ids, dated on/after its startsOn or trained ahead. */
const creditWindow = (s: RotationState, q: Queue): Workout[] =>
  (s.workouts ?? []).filter(w =>
    routineIdsOf(w).some(
      id =>
        q.ids.includes(id) &&
        ((w.d || '') >= (q.startsOn ?? '') || (countsSince(q, id) > 0 && (w.start ?? 0) >= countsSince(q, id)))
    )
  )

/**
 * `now`, or later still when a workout already in the credit window would otherwise re-credit
 * the new pass — a backdated or future-clock finish, or one just written by the caller. The done
 * rule's first clause is `w.start >= since` with no date bound of its own, so `since` is the only
 * thing keeping an old pass's own workouts from also ticking the new one.
 */
const sinceAfter = (s: RotationState, q: Queue, now: number): number =>
  Math.max(now, ...creditWindow(s, q).map(w => (w.start ?? 0) + 1))

const dropPlans = (s: RotationState, drop: (iso: string, id: string) => boolean): void => {
  const plan = Object.entries(s.dayPlan ?? {})
  const kept = plan.filter(([iso, id]) => !drop(iso, id))
  if (kept.length === plan.length) return
  s.dayPlan = Object.fromEntries(kept)
  dropNotes(
    s,
    plan.filter(([iso, id]) => drop(iso, id))
  )
}

/**
 * Clears dayPlan pins dated `today` or later that name one of `ids` — a pass no longer owns
 * them (dropped by an edit, thrown away by a restart, or ended outright), so a leftover pin never
 * resurfaces as an "open" pin on a session that isn't this pass's any more (pinState, queue.ts)
 * or, once no queue is left at all, as a plain routine override history.ts was never meant to
 * read it as. A refill (refillAfter) does not call it: a day planned ahead for a session of the
 * rotation is the user's plan for the next round too.
 */
const sweepPins = (s: RotationState, ids: readonly string[], today: string): void => {
  if (ids.length) dropPlans(s, (iso, id) => iso >= today && ids.includes(id))
}

/**
 * The ids an explicit stop or restart sweeps: the pass's own, and for a pass this app manages
 * every routine of its loop. A loop with rest days or repeats runs one segment at a time and a
 * refill keeps plans, so a pin on another segment's routine can still be waiting.
 */
const ownedIds = (s: RotationState, q: Queue): string[] =>
  q.rotationId && q.rotationId === s.rotation?.id ? [...new Set([...q.ids, ...rotationIds(s)])] : q.ids

/** Settings → Rotation with a saved rotation and no queue. False when nothing valid is left to start. */
export function startPass(s: RotationState, today = todayISO(), now = Date.now()): boolean {
  const rot = s.rotation
  const seq = sequenceOf(s)
  const seg = rot && seq.length && !isSimpleSequence(seq) ? segmentAt(seq, rot.at) : null
  if (rot && seg) {
    s.rotation = { ...rot, at: seg.start }
    s.queue = newPass(seg.ids, rot.label || '', rot.id, today, now)
    return true
  }
  const ids = rotationIds(s)
  if (!rot || !ids.length) return false
  s.queue = newPass(ids, rot.label || '', rot.id, today, now)
  return true
}

/**
 * How many places of the loop before its running part hold routine `id`. The loop is read without a deleted
 * routine (sequenceOf), so with those places gone `at` has to move up by as many to point at the same part.
 */
export const placesBefore = (s: RotationState, id: string): number =>
  sequenceOf(s)
    .slice(0, s.rotation?.at ?? 0)
    .filter(x => x === id).length

/**
 * placesBefore's way back, for when `id` is in the loop again: where the part that started at `at` without it
 * starts now. That is `was`, its place before the delete, unless the loop has moved on since.
 */
export function startWith(s: RotationState, id: string, at: number, was: number | undefined): number {
  const seq = sequenceOf(s)
  if (was != null && was - seq.slice(0, was).filter(x => x === id).length === at) return was
  let i = 0
  for (let left = at; i < seq.length && (left > 0 || seq[i] === id); i++) if (seq[i] !== id) left--
  return i
}

/**
 * The running part of this app's own loop (`was`) had only the routine just deleted: the loop goes on with the
 * part after it, which now stands at `at`, on the day this one was to start.
 */
export function passAfterRemoval(s: RotationState, was: LiveQueue, today = todayISO()): void {
  if (queueOf(s) || !was.rotationId || was.rotationId !== s.rotation?.id) return
  if (startPass(s, was.startsOn > today ? was.startsOn : today))
    s.queue = { ...(s.queue as Queue), from: clocksOf(s, was) }
}

/** Since when a workout counts for each routine of the loop, as the pass `q` has it (TRAINED AHEAD). */
const clocksOf = (s: RotationState, q: Queue): Record<string, number> =>
  Object.fromEntries(rotationIds(s).map(id => [id, countsSince(q, id)]))

/**
 * A deleted routine is back in the loop, and the round has gone on since (routines.ts restoreRoutine): the running
 * pass has it again where the loop has it. A pass that is no part of the loop is left alone, with the routine at `place`.
 */
export function passWithRestored(s: RotationState, q: Queue, id: string, place: number): void {
  const seq = sequenceOf(s)
  const without = seq.filter(x => x !== id)
  const own = isOwnPass(s, q)
  if (own && !isSimpleSequence(seq)) s.queue = { ...q, ids: segmentAt(seq, s.rotation?.at)?.ids ?? q.ids }
  else if (own && isCircular(q.ids, without)) {
    const first = seq.indexOf(q.ids[0] ?? '')
    s.queue = { ...q, ids: [...seq.slice(first), ...seq.slice(0, first)] }
  } else if (place >= 0 && !q.ids.includes(id))
    s.queue = { ...q, ids: [...q.ids.slice(0, place), id, ...q.ids.slice(place)] }
}

/** The places of the rest days that stand right before the place `at` of the loop, round its end too. */
function restsBefore(seq: readonly string[], at: number): number[] {
  const out: number[] = []
  for (let i = 1; i <= seq.length; i++) {
    const place = (at - i + seq.length) % seq.length
    if (seq[place] !== REST) break
    out.push(place)
  }
  return out
}

/**
 * Which places of the loop `old` are still there in the edited loop `seq`, and where: the longest order the two have in
 * common, so a routine that was moved counts as new where it landed. Of two that swapped, the one still to do (from
 * `at` on) is taken as the one that stayed, and a routine rather than a rest day. Where one still to do could be either
 * of two in `seq`, it is the later.
 */
function keptPlaces(old: readonly string[], at: number, seq: readonly string[]): Map<number, number> {
  const worth = (i: number): number => 1000 + (i >= at ? 1 : 0) - (old[i] === REST ? 1 : 0)
  // best[i][j]: the most that old from i on and seq from j on have in common.
  const best = Array.from({ length: old.length + 1 }, () => Array<number>(seq.length + 1).fill(0))
  const cell = (i: number, j: number): number => best[i]?.[j] ?? 0
  const both = (i: number, j: number): number => (old[i] === seq[j] ? worth(i) + cell(i + 1, j + 1) : -1)
  for (let i = old.length - 1; i >= 0; i--)
    for (let j = seq.length - 1; j >= 0; j--)
      best[i]?.splice(j, 1, Math.max(cell(i + 1, j), cell(i, j + 1), both(i, j)))
  const kept = new Map<number, number>()
  for (let i = 0, j = 0; i < old.length && j < seq.length; ) {
    if (i >= at && cell(i, j + 1) === cell(i, j)) j++
    else if (both(i, j) === cell(i, j)) kept.set(i++, j++)
    else if (cell(i + 1, j) === cell(i, j)) i++
    else j++
  }
  return kept
}

/**
 * Where the part that started at `at` in the loop `old` starts in the edited loop `seq`: right after the last
 * place that stood before it and is still there, or was only moved up to it. What is new in between comes next.
 */
export function placeAfterEdit(old: readonly string[], at: number, seq: readonly string[]): number {
  if (!at || at >= old.length) return 0
  const kept = keptPlaces(old, at, seq)
  let start = 0
  let end = seq.length
  for (const [was, is] of kept) {
    if (was < at) start = is + 1
    else end = Math.min(end, is)
  }
  const moved = old.slice(0, at).filter((id, i) => id !== REST && !kept.has(i))
  for (let i = start; i < end; i++) {
    const which = moved.indexOf(seq[i] ?? '')
    if (which < 0) continue
    moved.splice(which, 1)
    start = i + 1
  }
  return start < seq.length ? start : 0
}

/** The workouts of the loop's own routines, the latest last. */
const loopWorkouts = (s: RotationState, seq: readonly string[]): Workout[] =>
  (s.workouts ?? [])
    .filter(w => isDay(w.d) && routineIdsOf(w).some(id => seq.includes(id)))
    .sort((x, y) => (x.d === y.d ? (x.start || 0) - (y.start || 0) : x.d < y.d ? -1 : 1))

// The queue a saved rotation or loop runs: the pass under way keeps its start, its clocks and its strictness.
function savedQueue(
  prev: Queue | null,
  ids: string[],
  label: string,
  rotationId: string,
  startsOn: string,
  now: number
): Queue {
  return {
    ids,
    since: prev?.since ?? now,
    startsOn,
    label,
    rotationId,
    ...(prev?.strict === true ? { strict: true } : {}),
    ...(prev?.from ? { from: prev.from } : {})
  }
}

/**
 * The day the pass `q` starts after an edit of its loop, from `old` with the pass at `was` to `seq` with it at `at`.
 * While the loop is in a rest day, or waits for tomorrow, a rest day taken out right before the running part takes its
 * day off with it, and one put in there adds it. A routine put in between is no reason to end a rest. Only when those
 * are the rest days being waited out: a part passed over (TRAINED AHEAD) leaves the ones of the part before it.
 */
function startAfterEdit(
  s: RotationState,
  q: LiveQueue,
  { old, was, seq, at }: { old: readonly string[]; was: number; seq: readonly string[]; at: number },
  today: string
): string {
  if (q.startsOn <= today) return q.startsOn
  const rests = restsBefore(old, was)
  const closed = loopWorkouts(s, old)
    .filter(w => w.d < q.startsOn)
    .at(-1)?.d
  if (!closed || addDays(closed, 1 + rests.length) !== q.startsOn) return q.startsOn
  const kept = keptPlaces(old, was, seq)
  const stayed = new Set(kept.values())
  const added = restsBefore(seq, at).filter(i => !stayed.has(i)).length
  const day = addDays(q.startsOn, added - rests.filter(i => !kept.has(i)).length)
  return day > today ? day : today
}

/**
 * The clocks of a pass after an edit. A routine it had done that now stands only before the running part was done in
 * this round: it counts anew, or the next round would take it for trained ahead.
 */
function clocksAfterEdit(q: Queue, done: readonly string[], seq: readonly string[], at: number, now: number): Queue {
  const behind = done.filter(id => !q.ids.includes(id) && seq.includes(id) && seq.lastIndexOf(id) < at)
  return behind.length ? { ...q, from: { ...q.from, ...Object.fromEntries(behind.map(id => [id, now])) } } : q
}

/**
 * Plan's editor save: create the rotation on the first save, adopt an externally written queue,
 * or apply an ordinary edit. An edit keeps the running pass's `since`/`startsOn`, and the done
 * rule is by routine id since `since`, so progress already logged survives a reorder — and an id
 * added back after it was already trained today reads as done straight away.
 */
export function saveRotation(
  s: RotationState,
  ids: string[],
  label: string,
  today = todayISO(),
  now = Date.now()
): void {
  // A loop has a session in it: rest days alone are nothing to run.
  if (!ids.some(id => id !== REST)) return
  settlePlace(s)
  const prev = queueOf(s)
  const old = sequenceOf(s)
  const own = isOwnPass(s, prev)
  const was = (!prev || own ? s.rotation?.at : 0) ?? 0
  const at = segmentAt(ids, placeAfterEdit(old, was, ids))?.start ?? 0
  // The start day of somebody else's queue is theirs: only a pass of this loop waits for its own rest days.
  const startsOn = prev && own ? startAfterEdit(s, prev, { old, was, seq: ids, at }, today) : (prev?.startsOn ?? today)
  const done = own ? queueDone(s, today) : []
  const owned = prev ? ownedIds(s, prev) : []
  if (!isSimpleSequence(ids)) saveLoop(s, { prev, seq: ids, label, at, startsOn, done, now })
  else {
    const rot: Rotation = { id: s.rotation?.id ?? uid(), sequence: ids, label }
    s.rotation = rot
    // The last rest day or repeat went, and the loop is one pass from here on: it begins where the loop stands.
    s.queue = savedQueue(prev, [...ids.slice(at), ...ids.slice(0, at)], label, rot.id, startsOn, now)
  }
  // A session dropped from the rotation leaves its future pin behind otherwise — dayPlan then
  // still resolves that date to a session the queue no longer has (pinState/queue.ts).
  sweepPins(
    s,
    owned.filter(id => !ids.includes(id)),
    today
  )
  if (prev) closeAfterEdit(s, prev, own, today, now)
}

/**
 * An edit (e.g. removing the last session still to do) can leave the pass complete on the
 * spot — without this it would sit idle until a workout happened to reach refillAfter. Only an
 * edit that removed or reordered sessions of a pass that already existed: a pass this save just
 * created or grew is complete only because its sessions were trained already, and those
 * workouts are exactly what it should be showing as done (building the loop one routine at a
 * time after training the first one today). The new pass follows refill semantics: it starts
 * the day after the last workout that credited this one, so nothing already logged re-ticks it.
 */
function closeAfterEdit(s: RotationState, prev: Queue, own: boolean, today: string, now: number): void {
  const ids = s.rotation?.sequence ?? []
  const simple = isSimpleSequence(ids)
  if (!(simple ? ids.every(id => prev.ids.includes(id)) : own) || !queueView(s, today)?.complete) return
  const q = queueOf(s) ?? prev
  const last = simple ? lastCreditDay(s, today) : lastCreditDay(s)
  if (!simple) advanceLoop(s, q, last, today, now)
  else
    s.queue = newPass(
      rotationIds(s),
      s.rotation?.label ?? '',
      s.rotation?.id ?? '',
      last ? dayAfter(last) : today,
      sinceAfter(s, q, now)
    )
}

/**
 * saveRotation for a loop with rest days or repeats (#536): the sequence is saved whole, and the
 * running pass becomes the segment at `at`. The pass keeps its since/startsOn, so progress already
 * logged counts, and a segment the edit left complete rolls on to the next one, as a refill would.
 */
function saveLoop(
  s: RotationState,
  edit: {
    prev: Queue | null
    seq: string[]
    label: string
    at: number
    startsOn: string
    /** What the pass had done before the edit. */
    done: readonly string[]
    now: number
  }
): void {
  const { prev, seq, label, at, startsOn, done, now } = edit
  // saveRotation only sends a loop here with a session in it, so it has a segment.
  const seg = segmentAt(seq, at) as Segment
  const rot: Rotation = { id: s.rotation?.id ?? uid(), sequence: seq, label, at: seg.start }
  const since = prev ? sinceAfter(s, prev, now) : now
  s.rotation = rot
  s.queue = clocksAfterEdit(savedQueue(prev, seg.ids, label, rot.id, startsOn, now), done, seq, seg.start, since)
}

/**
 * The next segment of a loop with rest days or repeats, after `q`; `bound` is the day it closed. A segment whose
 * sessions were all trained ahead is passed over (TRAINED AHEAD), at most once round the loop.
 */
function advanceLoop(s: RotationState, q: Queue, bound: string | null | undefined, today: string, now: number): void {
  const rot = s.rotation
  const seq = sequenceOf(s)
  const seg = rot ? segmentAt(seq, rot.at) : null
  let next = seg ? segmentAt(seq, seg.next) : null
  // Only called for a loop that has sessions, which always has a next segment.
  if (!rot || !seg || !next) return
  const day = addDays(bound ? dayAfter(bound) : today, seg.rest)
  // An edit can close a part that was trained ahead, while the loop still waits after the part before it: that wait stays.
  const early = !routineIdsOf(loopWorkouts(s, seq).at(-1)).some(id => q.ids.includes(id))
  const startsOn = early && q.startsOn && q.startsOn > day ? q.startsOn : day
  const from = clocksOf(s, q)
  let closed: Queue = q
  for (let i = 0; i < seq.length; i++) {
    const since = sinceAfter(s, closed, now)
    for (const id of closed.ids) from[id] = since
    s.rotation = { ...rot, at: next.start }
    s.queue = closed = { ...newPass(next.ids, rot.label || '', rot.id, startsOn, since), from: { ...from } }
    if (!queueView(s, today)?.complete) return
    next = segmentAt(seq, next.next) ?? next
  }
}

/**
 * The routines of this app's own loop that a later part of it has, and that were trained already: they will be
 * ticked when that part comes up (TRAINED AHEAD). `[]` for a loop that is one pass.
 */
export function trainedAhead(s: RotationState): string[] {
  const q = queueOf(s)
  if (!q || !isOwnPass(s, q)) return []
  return rotationIds(s).filter(
    id =>
      !q.ids.includes(id) &&
      countsSince(q, id) > 0 &&
      (s.workouts ?? []).some(w => (w.start ?? 0) >= countsSince(q, id) && routineIdsOf(w).includes(id))
  )
}

/**
 * Ends the current pass without touching the saved sequence — "Use Fixed Week", or the editor
 * emptied down to nothing. Sweeps the same future pins saveRotation does, so a dropped pass never
 * resurfaces as a plain routine override (history.ts) once the weekday plan is back in charge.
 */
export function stopPass(s: RotationState, today = todayISO()): void {
  const q = queueOf(s)
  if (q) sweepPins(s, ownedIds(s, q), today)
  s.queue = null
}

/**
 * "How you train: Rotation", the one switch Plan and Settings share. Holds Rotation selected
 * (S.scheduleMode) and starts a pass from the saved sequence when there is one to start. A
 * malformed queue is not a live pass: Plan's recovery is the honest answer there, not a new pass
 * written over data another client may still fix. Returns true when a pass started.
 */
export function chooseRotation(s: RotationState, today = todayISO(), now = Date.now()): boolean {
  s.scheduleMode = 'rotation'
  if (queueRecovery(s) || !rotationIds(s).length) return false
  return startPass(s, today, now)
}

/**
 * "How you train: Fixed week". Stops this app's own pass and keeps the saved sequence for a
 * later start; the weekday plan was never touched. A planner's queue (no matching rotationId)
 * is never this app's to drop, so only the mode flag moves for it.
 */
export function chooseFixedWeek(s: RotationState, today = todayISO()): void {
  const q = queueOf(s)
  const external = !!q && (!s.rotation || q.rotationId !== s.rotation.id)
  if (!external) stopPass(s, today)
  s.scheduleMode = 'week'
}

/**
 * The latest date a workout that has happened can carry: today, plus a day of slack for a device
 * in a time zone ahead of this one (the CSV import allows the same). A date past it came from a
 * calendar that is wrong, or from an API client.
 */
const latestDay = (today: string): string => dayAfter(today)

/**
 * The latest day a workout could have credited the current pass, or null. A date past
 * latestDay(today) is left out: taken as the day the pass was last credited, it parked the next
 * pass until the day after it. A workout dated tomorrow still counts, so the next pass starts
 * after it and that workout cannot be credited to both.
 */
const lastCreditDay = (s: RotationState, today?: string): string | null => {
  const q = queueOf(s)
  if (!q) return null
  // Without `today` there is no upper bound (the loop's own callers), as before. A date that is
  // not a calendar day (a hand-edited backup) bounds nothing: the next pass could not be dated from it.
  const days = creditWindow(s, q)
    .map(w => w.d)
    .filter(d => isDay(d) && (!today || d <= latestDay(today)))
  return days.sort().at(-1) ?? null
}

/**
 * Plan's "Start new pass": throw the current pass away and begin the saved sequence again, right
 * now. Today is its first day, so Home, Start and the day sheet all name its first session as
 * today's, and nothing logged before this moment counts for it (`strict`, queue.ts): a session
 * done earlier today was the old pass's, even under the same routine name.
 */
export function startNewPass(s: RotationState, today = todayISO(), now = Date.now()): void {
  const rot = s.rotation
  if (!rot) return
  // A loop with rest days or repeats starts over from its first segment (#536).
  const seq = sequenceOf(s)
  const loop = seq.length && !isSimpleSequence(seq) ? segmentAt(seq, 0) : null
  if (loop) s.rotation = { ...rot, at: loop.start }
  const ids = loop ? loop.ids : rotationIds(s)
  if (!ids.length) return
  const q = queueOf(s)
  if (q) sweepPins(s, ownedIds(s, q), today)
  // A live workout on one of the loop's routines, already running when the loop is started over,
  // belongs to the new pass: otherwise `strict` + since=now means it never counts once finished.
  // Still never earlier than the old pass's own workouts (sinceAfter's floor).
  const a = s.active
  const start =
    a &&
    !a.backfill &&
    a.start != null &&
    Number.isFinite(a.start) &&
    a.start <= now &&
    routineIdsOf(a).some(id => ids.includes(id))
      ? a.start
      : null
  const since = start != null ? (q ? sinceAfter(s, q, start) : start) : q ? sinceAfter(s, q, now) : now
  s.queue = { ...newPass(ids, rot.label || '', rot.id, today, since), strict: true }
}

/** Is `ids` some circular ordering of `seq`? (Both already normalized, so ids are unique.) */
const isCircular = (ids: readonly string[], seq: readonly string[]): boolean => {
  if (!ids.length || ids.length !== seq.length) return false
  const i = seq.indexOf(ids[0] ?? '')
  return i >= 0 && ids.every((id, n) => seq[(i + n) % seq.length] === id)
}

/** `seq` rotated to begin just after `afterId`; unchanged when the id is not in it. */
const rotate = (seq: string[], afterId: string | null): string[] => {
  const i = afterId == null ? -1 : seq.indexOf(afterId)
  return i < 0 ? seq : [...seq.slice(i + 1), ...seq.slice(0, i + 1)]
}

/**
 * Called with the state a finished workout has just been written into, before refillAfter. A
 * workout on a session the running pass this app manages already counted done (a redo) starts
 * the pass over from that session: the rotation rotated to begin with it (the earliest in
 * sequence order when it credits several), strict from this workout's start and dated from its
 * day, so this workout counts for its first session and nothing logged before it does. Plans are
 * kept. One that did a day set by hand, its own (S.dayPlan) or one of the next (day-plans.ts), is an extra beside the
 * loop, which keeps its place.
 * A loop with rest days or repeats (#536) keeps its segments, and a pass that no longer
 * matches its rotation is left for the editor. Returns true when it replaced `s.queue`.
 */
export function restartOnRedo(s: RotationState, w: RotWorkout | null | undefined, today = todayISO()): boolean {
  const q = queueOf(s)
  const rot = s.rotation
  if (!q?.rotationId || !rot?.id || q.rotationId !== rot.id) return false
  if (!isSimpleSequence(sequenceOf(s))) return false
  const seq = rotationIds(s)
  const wStart = w?.start,
    wDay = w?.d
  if (!w || !isCircular(q.ids, seq) || wStart == null || !Number.isFinite(wStart) || !wDay) return false
  const others = (s.workouts ?? []).filter(x => x !== w && (w.id == null || x.id !== w.id))
  // The new pass counts by clock from this start, so a workout of the pass started after it would
  // count for it too: a backdated redo like that only credits.
  if (others.some(x => (x.start ?? 0) >= wStart && routineIdsOf(x).some(id => q.ids.includes(id)))) return false
  const before = queueDone({ ...s, workouts: others }, wDay > today ? wDay : today)
  const credited = routineIdsOf(w)
  const planned = (id: string): boolean =>
    s.dayPlan?.[wDay] === id || [...donePlans(s, id).values()].some(x => x === w || (w.id != null && x.id === w.id))
  const redo = seq.find(id => credited.includes(id) && before.includes(id) && !planned(id))
  if (!redo) return false
  const i = seq.indexOf(redo)
  s.queue = { ...newPass([...seq.slice(i), ...seq.slice(0, i)], rot.label || '', rot.id, wDay, wStart), strict: true }
  return true
}

/**
 * Called with the state a finished workout has just been written into. Replaces a COMPLETE pass
 * this app manages with the next one and returns true; returns false — leaving `S.queue`
 * untouched — for an incomplete pass, a queue with no matching `rotationId`, or a managed pass
 * that no longer matches its rotation (the editor will resync it on the next save).
 *
 * The next pass is the rotation, rotated so it begins after the final queue id this workout
 * credited: `[A,B,C]` closed by C repeats as `[A,B,C]`, closed by B becomes `[C,A,B]`.
 */
export function refillAfter(s: RotationState, w: RotWorkout, today = todayISO(), now = Date.now()): boolean {
  const q = queueOf(s)
  settlePlace(s)
  const rot = s.rotation
  if (!q?.rotationId || !rot?.id || q.rotationId !== rot.id) return false
  if (!queueView(s, today)?.complete) return false
  const full = sequenceOf(s)
  if (full.length && !isSimpleSequence(full)) {
    // A loop with rest days or repeats (#536): the pass must be the segment at `at`, or the
    // editor resyncs it on its next save, as for a simple loop that no longer matches.
    const seg = segmentAt(full, rot.at)
    if (!seg || !sameIds(seg.ids, q.ids)) return false
    advanceLoop(
      s,
      q,
      [w.d, lastCreditDay(s)]
        .filter((d): d is string => isDay(d))
        .sort()
        .at(-1),
      today,
      now
    )
    return true
  }
  const seq = rotationIds(s)
  if (!isCircular(q.ids, seq)) return false
  const credited = routineIdsOf(w)
  const last = q.ids.filter(id => credited.includes(id)).at(-1) ?? null
  // The same dates as lastCreditDay; with none of them left, the next pass starts today, as an
  // edit's does (saveRotation).
  const bound = [w.d, lastCreditDay(s, today)]
    .filter((d): d is string => isDay(d) && (d as string) <= latestDay(today))
    .sort()
    .at(-1)
  // The rotation's own label only — never the closing pass's (q.label): once adopted from a
  // planner, that would otherwise repeat its original week name ("US W1") on every pass this app
  // generates on its own from then on.
  s.queue = newPass(rotate(seq, last), rot.label || '', rot.id, bound ? dayAfter(bound) : today, sinceAfter(s, q, now))
  return true
}

/**
 * A complete pass this app manages, refilled as the finish that completed it would have
 * (refillAfter), taking the latest workout that credited it as that finish. For a copy that
 * reached this state without a finish on this device: a sync merge that took both devices'
 * sessions of the pass, or kept the other copy's queue over this one's refill. Returns true when
 * it refilled; anything else (no managed pass, an incomplete one) is left alone.
 */
export function refillIfComplete(s: RotationState, today = todayISO(), now = Date.now()): boolean {
  const q = queueOf(s)
  if (!q?.rotationId || !s.rotation?.id || q.rotationId !== s.rotation.id) return false
  if (!queueView(s, today)?.complete) return false
  const last = creditWindow(s, q)
    .filter(w => w.d <= latestDay(today))
    .sort((x, y) => (x.d === y.d ? (x.start || 0) - (y.start || 0) : x.d < y.d ? -1 : 1))
    .at(-1)
  return last ? refillAfter(s, last, today, now) : false
}
