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
import { queueOf, queueView, queueDone, type LiveQueue, type Queue, type QueueState } from './queue.ts'
import { addDays, isDay } from './time.ts'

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

/** Workouts that could have credited `q`'s pass: dated on/after its startsOn, matching one of its ids. */
const creditWindow = (s: RotationState, q: Queue): Workout[] =>
  (s.workouts ?? []).filter(w => (w.d || '') >= (q.startsOn ?? '') && routineIdsOf(w).some(id => q.ids.includes(id)))

/**
 * `now`, or later still when a workout already in the credit window would otherwise re-credit
 * the new pass — a backdated or future-clock finish, or one just written by the caller. The done
 * rule's first clause is `w.start >= since` with no date bound of its own, so `since` is the only
 * thing keeping an old pass's own workouts from also ticking the new one.
 */
const sinceAfter = (s: RotationState, q: Queue, now: number): number =>
  Math.max(now, ...creditWindow(s, q).map(w => (w.start ?? 0) + 1))

/**
 * Clears dayPlan pins dated `today` or later that name one of `ids` — a pass no longer owns
 * them (dropped by an edit, thrown away by a restart, or ended outright), so a leftover pin never
 * resurfaces as an "open" pin on a session that isn't this pass's any more (pinState, queue.ts)
 * or, once no queue is left at all, as a plain routine override history.ts was never meant to
 * read it as. A refill (refillAfter) does not call it: a day planned ahead for a session of the
 * rotation is the user's plan for the next round too.
 */
const sweepPins = (s: RotationState, ids: readonly string[], today: string): void => {
  const plan = s.dayPlan
  if (!ids.length || !plan) return
  Object.keys(plan).forEach(iso => {
    if (iso >= today && ids.includes(plan[iso] ?? '')) delete plan[iso]
  })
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
  startPass(s, was.startsOn > today ? was.startsOn : today)
}

/**
 * Plan's editor save: create the rotation on the first save, adopt an externally written queue,
 * or apply an ordinary edit. An edit keeps the running pass's `since`/`startsOn`, and the done
 * rule is by routine id since `since`, so progress already logged survives a reorder — and an id
 * added back after it was already trained today reads as done straight away.
 */
// The queue a saved rotation or loop runs: the pass under way keeps its start and strictness.
function savedQueue(
  prev: Queue | null,
  ids: string[],
  label: string,
  rotationId: string,
  today: string,
  now: number
): Queue {
  return {
    ids,
    since: prev?.since ?? now,
    startsOn: prev?.startsOn ?? today,
    label,
    rotationId,
    ...(prev?.strict === true ? { strict: true } : {})
  }
}

// The pins of sessions the save took out: of the pass (not in `kept`), and of any other part of
// the old loop (not in `all`), since refills keep plans.
function sweepDropped(
  s: RotationState,
  prev: Queue | null,
  owned: string[],
  kept: string[],
  all: string[],
  today: string
) {
  sweepPins(
    s,
    (prev?.ids ?? []).filter(id => !kept.includes(id)),
    today
  )
  sweepPins(
    s,
    owned.filter(id => !all.includes(id)),
    today
  )
}

export function saveRotation(
  s: RotationState,
  ids: string[],
  label: string,
  today = todayISO(),
  now = Date.now()
): void {
  if (!ids.length) return
  if (!isSimpleSequence(ids)) {
    saveLoop(s, ids, label, today, now)
    return
  }
  const prev = queueOf(s)
  const owned = prev ? ownedIds(s, prev) : []
  const rot: Rotation = { id: s.rotation?.id ?? uid(), sequence: ids, label }
  s.rotation = rot
  s.queue = savedQueue(prev, ids, label, rot.id, today, now)
  // A session dropped from the rotation leaves its future pin behind otherwise — dayPlan then
  // still resolves that date to a session the queue no longer has (pinState/queue.ts).
  sweepDropped(s, prev, owned, ids, ids, today)
  // An edit (e.g. removing the last session still to do) can leave the pass complete on the
  // spot — without this it would sit idle until a workout happened to reach refillAfter. Only an
  // edit that removed or reordered sessions of a pass that already existed: a pass this save just
  // created or grew is complete only because its sessions were trained already, and those
  // workouts are exactly what it should be showing as done (building the loop one routine at a
  // time after training the first one today). The new pass follows refill semantics: it starts
  // the day after the last workout that credited this one, so nothing already logged re-ticks it.
  if (prev && ids.every(id => prev.ids.includes(id)) && queueView(s, today)?.complete) {
    const q = queueOf(s) ?? prev
    const last = lastCreditDay(s, today)
    sweepPins(s, q.ids, today)
    s.queue = newPass(rotationIds(s), label, rot.id, last ? dayAfter(last) : today, sinceAfter(s, q, now))
  }
}

/**
 * saveRotation for a loop with rest days or repeats (#536): the sequence is saved whole, and the
 * running pass becomes the segment at `at` (kept while it still starts a segment of the edited
 * loop, else the loop's first). The pass keeps its since/startsOn, so progress already logged
 * counts, and a segment the edit left complete rolls on to the next one, as a refill would.
 */
function saveLoop(s: RotationState, seq: string[], label: string, today: string, now: number): void {
  const prev = queueOf(s)
  const ownPrev = !!prev && !!s.rotation && prev.rotationId === s.rotation.id
  const owned = prev ? ownedIds(s, prev) : []
  const was = s.rotation?.at
  const at = was != null && Number.isInteger(was) && was < seq.length && seq[was] !== REST ? was : 0
  const rot: Rotation = { id: s.rotation?.id ?? uid(), sequence: seq, label, at }
  s.rotation = rot
  // saveRotation only sends a loop here with a session in it, so it has a segment.
  const seg = segmentAt(seq, at) as Segment
  rot.at = seg.start
  s.queue = savedQueue(prev, seg.ids, label, rot.id, today, now)
  sweepDropped(s, prev, owned, seg.ids, seq, today)
  if (prev && ownPrev && queueView(s, today)?.complete) {
    const q = queueOf(s) ?? prev
    const last = lastCreditDay(s)
    sweepPins(s, q.ids, today)
    advanceLoop(s, q, last, today, now)
  }
}

/** The next segment of a loop with rest days or repeats, after `q`; `bound` is the day it closed. */
function advanceLoop(s: RotationState, q: Queue, bound: string | null | undefined, today: string, now: number): void {
  const rot = s.rotation
  const seq = sequenceOf(s)
  const seg = rot ? segmentAt(seq, rot.at) : null
  const next = seg ? segmentAt(seq, seg.next) : null
  // Only called for a loop that has sessions, which always has a next segment.
  if (!rot || !seg || !next) return
  s.rotation = { ...rot, at: next.start }
  const startsOn = addDays(bound ? dayAfter(bound) : today, seg.rest)
  s.queue = newPass(next.ids, rot.label || '', rot.id, startsOn, sinceAfter(s, q, now))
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
 * kept. A loop with rest days or repeats (#536) keeps its segments, and a pass that no longer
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
  const redo = seq.find(id => credited.includes(id) && before.includes(id))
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
  const rot = s.rotation
  if (!q?.rotationId || !rot?.id || q.rotationId !== rot.id) return false
  if (!queueView(s, today)?.complete) return false
  const full = sequenceOf(s)
  if (full.length && !isSimpleSequence(full)) {
    // A loop with rest days or repeats (#536): the pass must be the segment at `at`, or the
    // editor resyncs it on its next save, as for a simple loop that no longer matches.
    const seg = segmentAt(full, rot.at)
    if (!seg || seg.ids.length !== q.ids.length || seg.ids.some((id, i) => id !== q.ids[i])) return false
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
