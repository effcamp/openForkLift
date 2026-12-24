// Pausing a running workout (#976). A phone call, the kids, a machine queue: the workout clock
// stops, and so do the rest, a hold and its count-in (store/useUI.ts pauseAuto), with their
// notifications. Resuming carries on from where it stopped.
//
// S.active.pausedAt is when it was paused (ms), so a reload, another device and the watch all see
// it paused. Resuming moves `start` on by the time paused, so everything that reads the workout's
// length from start and end (the header clock, the saved duration, Health Connect) counts
// time trained, not time on the clock; `pausedMs` adds up the pauses, for the record. Finishing
// while paused ends the workout at the pause. `pauses` keeps each pause's span ({ from, to }) for
// the live session only: the sets keep their real tick times, so the session's end
// (finish-workout.ts sessionEnd) must not read a 30-minute pause between two sets as the
// workout being over (#1021).

/** The running session, as far as pausing reads and writes it. */
export interface Pausable {
  start?: number
  pausedAt?: number
  pausedMs?: number
  pauses?: PauseSpan[]
  backfill?: unknown
  editingWorkoutId?: string | null
}
export interface PauseSpan {
  from: number
  to: number
}
type Maybe = Pausable | null | undefined

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Whether this workout is paused. Only a live one can be: not a past workout logged or edited. */
export const isPaused = (A: Maybe): boolean => !!A && num(A.pausedAt) > 0

/** Whether this workout can be paused at all: running live, with a start. */
export const canPause = (A: Maybe): boolean => !!A && !A.backfill && A.editingWorkoutId == null && num(A.start) > 0

/** The workout paused at `now`; unchanged if it cannot be or already is. Mutates and returns `A`. */
export function pauseWorkout<T extends Maybe>(A: T, now: number = Date.now()): T {
  if (!A || !canPause(A) || isPaused(A)) return A
  A.pausedAt = Math.max(num(A.start), now)
  return A
}

/** The workout running again at `now`, its start moved on by the pause. Mutates and returns `A`. */
export function resumeWorkout<T extends Maybe>(A: T, now: number = Date.now()): T {
  if (!A || !isPaused(A)) return A
  const held = Math.max(0, now - num(A.pausedAt))
  A.start = num(A.start) + held
  A.pausedMs = num(A.pausedMs) + held
  if (held > 0) A.pauses = [...(Array.isArray(A.pauses) ? A.pauses : []), { from: num(A.pausedAt), to: now }]
  delete A.pausedAt
  return A
}

/** How long the workout has run at `now`, its pauses left out (ms). */
export const elapsedMs = (A: Maybe, now: number = Date.now()): number =>
  !A || !(num(A.start) > 0) ? 0 : Math.max(0, (isPaused(A) ? num(A.pausedAt) : now) - num(A.start))

/** When a workout finished at `end` stopped: at its pause, if it was paused. */
export const stopAt = (A: Maybe, end: number): number => (isPaused(A) ? Math.min(end, num(A?.pausedAt)) : end)

/** What a finished workout keeps of its pauses: how long they were in all, if there were any. */
export const pausesOf = (A: Maybe): { pausedMs?: number } =>
  num(A?.pausedMs) > 0 ? { pausedMs: num(A?.pausedMs) } : {}

/** The spans this workout stood paused, up to `now` (a pause still running included). */
export function pauseSpans(A: Maybe, now: number = Date.now()): PauseSpan[] {
  const all: (PauseSpan | null | undefined)[] = Array.isArray(A?.pauses) ? A.pauses : []
  const spans = all
    .filter((p): p is PauseSpan => num(p?.from) > 0 && num(p?.to) > num(p?.from))
    .map(p => ({ from: num(p.from), to: num(p.to) }))
  const at = num(A?.pausedAt)
  if (isPaused(A) && now > at) spans.push({ from: at, to: now })
  return spans
}

/** How much of the time between `a` and `b` the workout stood paused. */
export function pausedBetween(spans: readonly PauseSpan[] | null | undefined, a: number, b: number): number {
  let ms = 0
  for (const p of spans ?? []) ms += Math.max(0, Math.min(b, p.to) - Math.max(a, p.from))
  return ms
}
