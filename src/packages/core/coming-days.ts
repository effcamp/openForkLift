// The coming days of a loop (#586): what is set for today and the days after it, for Lift's list and the MCP's week plan.
//
// A loop has no weekdays, so most days have nothing set: they are OPEN, and what you train then is whatever is next in the
// loop. An open day is no promise. Only the first one says what is next right now, since that is all that is known.
// Nothing is stored here: a day set by hand is `S.dayPlan` (the day sheet), read by the same rules as everywhere else
// (history.ts effectiveRoutineIds, queue.ts).
import { effectiveRoutineIds } from './history.ts'
import { floatingNext, isOwnPass, pinState, queueNext, queueOf } from './queue.ts'
import { isSimpleSequence, scheduleModeOf, sequenceOf } from './rotation.ts'
import { todayISO } from './format.ts'
import { addDays } from './time.ts'
import type { State } from './model.ts'

export interface ComingDay {
  iso: string
  /** `done`: trained already. `rest` and `planned`: set. `open`: nothing is. */
  kind: 'done' | 'rest' | 'planned' | 'open'
  /** Who set it: you, for this date; the loop, for a rest day it has now; a fixed weekday beside the loop. */
  by: 'you' | 'loop' | 'weekday' | null
  /** The routines of a planned day. */
  ids: string[]
  /** On the first day nothing else is set for: the routine that is next in the loop now. */
  next: string | null
}

/** Whether the days are those of your own loop, running or not: a planner's week and fixed weekdays have their own words. */
export const daysOfLoop = (S: State): boolean =>
  scheduleModeOf(S) === 'rotation' && (!queueOf(S) || isOwnPass(S, queueOf(S)))

/** The rest days of the loop itself, while it waits for its next part. Between two rounds without one, nothing is said. */
const loopRests = (S: State, iso: string): boolean => {
  const q = queueOf(S)
  return !!q && iso < q.startsOn && !isSimpleSequence(sequenceOf(S))
}

/** What is set for one day, from `today` on. */
export function comingDay(S: State, iso: string, today: string = todayISO()): Omit<ComingDay, 'iso' | 'next'> {
  const set = S.dayPlan?.[iso]
  const trained = iso === today ? (S.workouts ?? []).filter(w => w.d === iso) : []
  // Something else was trained today: what was set for it is still to do.
  const stillSet =
    !!set &&
    S.routines.some(r => r.id === set) &&
    pinState(S, set, today, iso) !== 'done' &&
    !trained.some(w => (w.routineIds ?? [w.routineId]).includes(set))
  if (trained.length && !stillSet) return { kind: 'done', by: null, ids: [] }
  if (set === 'rest') return { kind: 'rest', by: 'you', ids: [] }
  const ids = effectiveRoutineIds(S, iso, today)
  if (set && ids.includes(set) && pinState(S, set, today, iso) !== 'done') return { kind: 'planned', by: 'you', ids }
  // What floats to this day is not set for it.
  const floats = queueNext(S, iso, today)
  const own = ids.filter(id => id !== floats)
  if (own.length) return { kind: 'planned', by: 'weekday', ids: own }
  return loopRests(S, iso) ? { kind: 'rest', by: 'loop', ids: [] } : { kind: 'open', by: null, ids: [] }
}

export function comingDays(S: State, today: string = todayISO(), n = 7): ComingDay[] {
  const from = queueOf(S)?.startsOn ?? today
  let next = floatingNext(S, today)
  return Array.from({ length: n }, (_, i) => {
    const iso = addDays(today, i)
    const day = comingDay(S, iso, today)
    const says = day.kind === 'open' && iso >= from ? next : null
    if (says) next = null
    return { iso, ...day, next: says }
  })
}
