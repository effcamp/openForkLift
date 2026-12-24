// Home's first card (#601): what is today's, and the one thing that comes after it.
//
// A loop or a coach's week offers its next session on whatever day you ask (history.ts effectiveRoutineIds), so once one
// is trained the one after it was "today's" at once. On the card a day has one of them: the next is what is next up.
// Nothing is stored here, and Start, the reminders and the calendar keep the queue's own answer.
import { comingDay } from './coming-days.ts'
import { todayISO } from './format.ts'
import { effectiveRoutineIds } from './history.ts'
import { floatingNext, isOwnPass, queueDone, queueNext, queueOf } from './queue.ts'
import { refillAfter, restartOnRedo, trainedAhead } from './rotation.ts'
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

const idsOf = (w: Pick<Workout, 'routineIds' | 'routineId'>): string[] =>
  Array.isArray(w.routineIds) ? w.routineIds : w.routineId ? [w.routineId] : []

const trainedOn = (S: State, iso: string): string[] => (S.workouts ?? []).filter(w => w.d === iso).flatMap(idsOf)

/** The routines that are today's: without the next session of a loop or a coach's week once one was trained today. */
export function todaysRoutineIds(S: State, today: string = todayISO()): string[] {
  const ids = effectiveRoutineIds(S, today, today)
  const floats = queueNext(S, today, today)
  if (!floats || S.dayPlan?.[today] === floats) return ids
  const counted = [...queueDone(S, today), ...trainedAhead(S)]
  return trainedOn(S, today).some(id => counted.includes(id)) ? ids.filter(id => id !== floats) : ids
}

/** The profile as finishing these routines now would leave it, as far as the plan goes (FinishWorkout.tsx). */
function afterTraining(S: State, ids: string[], today: string, now: number): State {
  if (!ids.length) return S
  const w = { id: 'next-up', d: today, start: now, end: now, name: '', routineIds: ids, entries: [] } as Workout
  const s = { ...S, workouts: [...(S.workouts ?? []), w] }
  restartOnRedo(s, w, today)
  refillAfter(s, w, today, now)
  return s
}

/** The day a queue that still waits goes on, when a day off lies before it. A new round that may start tomorrow has none. */
function goesOn(S: State, today: string): string | null {
  const q = queueOf(S)
  if (!q || q.startsOn <= today) return null
  const restBefore = q.startsOn > addDays(today, 1) || !trainedOn(S, today).length
  return restBefore || !isOwnPass(S, q) ? q.startsOn : null
}

/** The first of the next days, up to `to` ahead, that has something planned; `on` is the day a waiting queue goes on. */
function firstPlanned(S: State, today: string, to: number, on: string | null, byYou: boolean): NextUp | null {
  for (let i = 1; i <= to; i++) {
    const iso = addDays(today, i)
    if (iso === on) return { ids: effectiveRoutineIds(S, iso, today), iso }
    const day = comingDay(S, iso, today)
    if (day.kind === 'planned' && (!byYou || day.by === 'you')) return { ids: day.ids, iso }
  }
  return null
}

/**
 * What comes after today: the next planned day, else what is next in the loop, or null when there is nothing. A fixed
 * weekday beside a loop is trained along with it, so it does not come before what the loop has open. Today's own
 * sessions count as trained; while a workout runs only that one does, so what is left of today comes first.
 */
export function nextUp(S: State, today: string = todayISO(), now: number = Date.now()): NextUp | null {
  const a = S.active
  const other = !!a && (!!a.editingWorkoutId || !!a.backfill)
  const after = afterTraining(S, a ? (other ? [] : idsOf(a)) : todaysRoutineIds(S, today), today, now)
  if (a) {
    // A session of the queue is only named while it is still to do; any other was done when it was trained today.
    const queued = queueOf(after)?.ids ?? []
    const done = trainedOn(after, today)
    const left = todaysRoutineIds(after, today).filter(id => queued.includes(id) || !done.includes(id))
    if (left.length) return { ids: left, iso: today }
  }
  const on = goesOn(after, today)
  const floats = floatingNext(after, today)
  if (!floats) return firstPlanned(after, today, FAR, on, false)
  return firstPlanned(after, today, NEAR, on, true) ?? { ids: [floats], iso: on }
}
