// Home's first card (#601): what is today's, and the one thing that comes after it.
//
// A loop or a coach's week offers its next session on whatever day you ask (history.ts effectiveRoutineIds), so once one
// is trained the one after it was "today's" at once. On the card a day has one of them: the next is what is next up.
// Nothing is stored here, and Start, the reminders and the calendar keep the queue's own answer.
import { comingDay } from './coming-days.ts'
import { todayISO } from './format.ts'
import { effectiveRoutineIds } from './history.ts'
import { floatingNext, isOwnPass, pinState, queueDone, queueNext, queueOf } from './queue.ts'
import { refillAfter, restartOnRedo, rotationIds, trainedAhead } from './rotation.ts'
import { addDays } from './time.ts'
import type { State, Workout } from './model.ts'

export interface NextUp {
  ids: string[]
  /** Its day. null: no day is set, it is next in the loop whenever you train. */
  iso: string | null
}

/** The days Lift's list shows. A plan further out says less about what is next than the loop does. */
const NEAR = 7
const FAR = 28

type Session = Pick<Workout, 'd' | 'start'> & { ids: string[] }

const idsOf = (w: Pick<Workout, 'routineIds' | 'routineId'>): string[] =>
  Array.isArray(w.routineIds) ? w.routineIds : w.routineId ? [w.routineId] : []

const trainedOn = (S: State, iso: string): string[] => (S.workouts ?? []).filter(w => w.d === iso).flatMap(idsOf)

/** The fixed weekdays from before the loop stay saved. Its own routines come in its order, not on those days. */
const besideTheLoop = (S: State, ids: string[]): string[] => {
  const own = isOwnPass(S, queueOf(S)) ? rotationIds(S) : []
  return ids.filter(id => !own.includes(id))
}

/** The routines that are today's: without the next session of a loop or a coach's week once one was trained today. */
export function todaysRoutineIds(S: State, today: string = todayISO()): string[] {
  const ids = effectiveRoutineIds(S, today, today)
  const q = queueOf(S)
  const set = S.dayPlan?.[today]
  if (!q || (set && ids.includes(set) && pinState(S, set, today, today) !== 'done')) return ids
  const trained = trainedOn(S, today)
  const floats = queueNext(S, today, today)
  const counted = [...queueDone(S, today), ...trainedAhead(S)]
  const next = floats && ids.includes(floats) && !trained.some(id => counted.includes(id)) ? floats : null
  // What the queue holds is today's by its order alone; a coach's own weekdays count again once the week is done.
  const beside = besideTheLoop(S, ids).filter(id => id !== floats && !(q.ids.includes(id) && trained.includes(id)))
  return next ? [next, ...beside] : beside
}

/** The profile as finishing this session now would leave it, as far as the plan goes (FinishWorkout.tsx). */
function afterTraining(S: State, { ids, d, start }: Session, today: string, now: number): State {
  if (!ids.length) return S
  const w = { id: 'next-up', d, start, end: now, name: '', routineIds: ids, entries: [] } as Workout
  const s = { ...S, workouts: [...(S.workouts ?? []), w] }
  restartOnRedo(s, w, today)
  refillAfter(s, w, today, now)
  return s
}

/** The session that counts as trained: the running one, or with none what is today's. An edit of a saved one is neither. */
function sessionOf(S: State, today: string, now: number): Session {
  const a = S.active
  if (!a) return { ids: todaysRoutineIds(S, today), d: today, start: now }
  return { ids: a.editingWorkoutId || a.backfill ? [] : idsOf(a), d: a.d || today, start: a.start || now }
}

/** The day a queue that still waits goes on, when a day off lies before it. A new round that may start tomorrow has none. */
function goesOn(S: State, today: string): string | null {
  const q = queueOf(S)
  if (!q || q.startsOn <= today) return null
  const restBefore = q.startsOn > addDays(today, 1) || !trainedOn(S, today).length
  return restBefore || !isOwnPass(S, q) ? q.startsOn : null
}

/**
 * What comes after today: the next planned day, else what is next in the loop, or null when there is nothing. A fixed
 * weekday beside a loop is trained along with it, so it does not come before what the loop has open; while the loop
 * waits, it does. Today's own sessions count as trained; while a workout runs only that one does, so what is left of
 * today comes first.
 */
export function nextUp(S: State, today: string = todayISO(), now: number = Date.now()): NextUp | null {
  const after = afterTraining(S, sessionOf(S, today, now), today, now)
  if (S.active) {
    // A session of the queue is only named while it is still to do; any other was done when it was trained today.
    const queued = queueOf(after)?.ids ?? []
    const done = trainedOn(after, today)
    const left = todaysRoutineIds(after, today).filter(id => queued.includes(id) || !done.includes(id))
    if (left.length) return { ids: left, iso: today }
  }
  const on = goesOn(after, today)
  const floats = floatingNext(after, today)
  for (let i = 1; i <= FAR; i++) {
    const iso = addDays(today, i)
    const day = comingDay(after, iso, today)
    const waits = !!on && iso < on
    const counts = iso === on || !floats || waits || (day.by === 'you' && i <= NEAR)
    if (!counts) continue
    const all = iso === on ? effectiveRoutineIds(after, iso, today) : day.kind === 'planned' ? day.ids : []
    const ids = day.by === 'weekday' && iso !== on ? besideTheLoop(after, all) : all
    if (ids.length) return { ids, iso }
  }
  return floats ? { ids: [floats], iso: null } : null
}
