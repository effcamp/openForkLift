// "Rest today" on Home: a day off you decide on the day, and may change your mind about.
//
// It is the per-date override the day sheet already writes (`S.dayPlan[iso] = 'rest'`), so the
// reminders, the widgets, the calendar and the MCP read it with no line of their own. Nothing of
// the plan moves: a rotation's next session is the first one not trained yet (queue.ts), so it is
// still next tomorrow, and a fixed weekday's session is passed over for this date alone. Taking
// the override away brings the day's plan back.
import { holdPlans, plannedSince } from './day-plans.ts'
import { todayISO } from './format.ts'
import { effectiveRoutineIds } from './history.ts'
import type { State } from './model.ts'

const trainedOn = (S: State, iso: string): boolean => (S.workouts ?? []).some(w => w.d === iso)

/** Can `iso` still become a rest day: something is planned on it, and nothing was trained. */
export const canRestOn = (S: State, iso: string, today: string = todayISO()): boolean =>
  !trainedOn(S, iso) && effectiveRoutineIds(S, iso, today).length > 0

/**
 * What a day marked as rest would train if it were not: the routines to go back to. [] when the
 * day is not marked, has no plan behind the mark, or was trained anyway.
 */
export function plannedWithoutRest(S: State, iso: string, today: string = todayISO()): string[] {
  if (S.dayPlan?.[iso] !== 'rest' || trainedOn(S, iso)) return []
  const { [iso]: _rest, ...dayPlan } = S.dayPlan
  return effectiveRoutineIds({ ...S, dayPlan }, iso, today)
}

/** Writes the override of one date, or with undefined takes it away. The note of a planned day stays, for the Undo. */
export function setDayPlan(s: Partial<State>, iso: string, v: string | undefined): void {
  const { [iso]: was, ...rest } = s.dayPlan ?? {}
  if (was !== undefined && was !== v && plannedSince(s, iso, was) != null) holdPlans(s, was)
  s.dayPlan = v === undefined ? rest : { ...rest, [iso]: v }
}
