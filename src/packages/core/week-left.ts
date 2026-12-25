// Workouts left this week (#753, thanks @unabomberlive): "2 of 4 left this week" on Home and in
// the widget snapshot, so the week's plan reads as a countdown and not only as a tally.
//
//  - Fixed week (and a planner's coach week): the streak card's own fraction (queue.ts
//    weekTally), planned minus done, so the two lines never disagree.
//  - Your own loop runs by order, not by weekday, so it has no week to count down and nothing is ever
//    left of it (#620). loopWeek says what is so instead: how many workouts this calendar week has,
//    and how many of the days still to come in it have a routine of the loop picked.
//
//  - Today's planned routine still open keeps at least one left: extra workouts earlier in the
//    week can reach the planned count, but "All done this week" over a Friday whose Legs is
//    still waiting reads wrong (QA2 1.4.5). Open = not named by a workout logged today, the rule
//    Home's Today row uses.
//
// The loop's weekly target (Settings, Workouts per week, S.weekTarget, 1 to 7) is not a countdown
// either: it scales the planned sets per muscle (muscles.ts).
//
// Nothing is stored here; null means "nothing to say".
import { weekTally, queueOf } from './queue.ts'
import { sequenceOf } from './rotation.ts'
import { comingDay, daysOfLoop } from './coming-days.ts'
import { weekKey, weekStartOf, todayISO } from './format.ts'
import { addDays } from './time.ts'
import { effectiveRoutineIds } from './history.ts'
import type { State } from './model.ts'

export const WEEK_TARGET_MAX = 7

/** The rotation's weekly target, 1 to 7, or null when none is set. */
export function weekTargetOf(S: Partial<State> | null | undefined): number | null {
  const n = Math.round(Number(S?.weekTarget))
  return n >= 1 && n <= WEEK_TARGET_MAX ? n : null
}

const whole = (S: Partial<State>): State => ({
  ...S,
  routines: S.routines || [],
  workouts: S.workouts || [],
  week: S.week || {}
})

/**
 * Your own loop's week: the workouts done in the week `today` is in, and the days after today in it that have a
 * routine of the loop picked and still to do. Null without a loop, or with neither.
 */
export function loopWeek(
  S: Partial<State> | null | undefined,
  today: string = todayISO()
): { done: number; planned: number } | null {
  if (!S) return null
  const st = whole(S)
  if (!daysOfLoop(st)) return null
  const ws = weekStartOf(st)
  const wk = weekKey(today, ws)
  const done = st.workouts.filter(w => w && weekKey(w.d, ws) === wk).length
  const loop = sequenceOf(st)
  let planned = 0
  for (let iso = addDays(today, 1); weekKey(iso, ws) === wk; iso = addDays(iso, 1)) {
    const day = comingDay(st, iso, today)
    if (day.kind === 'planned' && day.by === 'you' && loop.includes(st.dayPlan?.[iso] ?? '')) planned++
  }
  return done || planned ? { done, planned } : null
}

/**
 * The week's count, for Home's week card and the widgets: the workouts done over what the week has planned (weekTally).
 * `planned` is 0 with no plan, and always in a loop, which only has what was done this calendar week, as loopWeek says it.
 */
export function weekCount(S: Partial<State>, today: string = todayISO()): { done: number; planned: number } {
  const st = whole(S)
  return daysOfLoop(st) ? { done: loopWeek(st, today)?.done ?? 0, planned: 0 } : weekTally(st, today)
}

/** `{ left, of, done }` for the week `today` is in, or null when there is no plan to count down, as in a loop. */
export function workoutsLeft(
  S: Partial<State> | null | undefined,
  today: string = todayISO()
): { left: number; of: number; done: number } | null {
  if (!S) return null
  const st = whole(S)
  if (daysOfLoop(st)) return null
  let tally
  try {
    tally = weekTally(st, today)
  } catch {
    return null
  }
  if (!tally || !(tally.planned > 0)) return null
  const left = Math.max(0, tally.planned - tally.done, todayOpen(st, today) ? 1 : 0)
  return { left, of: tally.planned, done: tally.done }
}

// Whether today has a planned routine that no workout logged today covers. A coach week's session
// is never covered by another workout (the queue only names one it does not count as done yet).
function todayOpen(S: State, today: string): boolean {
  let ids: string[]

  try {
    ids = effectiveRoutineIds({ dayPlan: {}, ...S }, today, today)
  } catch {
    return false
  }
  if (!ids.length) return false
  const queueIds = queueOf(S)?.ids ?? []
  const logged = S.workouts.filter(w => w && w.d === today)
  const covered = (id: string) =>
    !queueIds.includes(id) &&
    logged.some(w => (Array.isArray(w.routineIds) ? w.routineIds : [w.routineId]).includes(id))
  return !ids.every(covered)
}
