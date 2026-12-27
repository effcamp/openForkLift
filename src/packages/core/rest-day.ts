// "Rest today" on Home: a day off you decide on the day, and may change your mind about.
//
// It is the per-date override the day sheet already writes (`S.dayPlan[iso] = 'rest'`), so the
// reminders, the widgets, the calendar and the MCP read it with no line of their own. What was due:
//
//   next in a rotation     nothing moves: the next session is the first one not trained yet (queue.ts),
//                          so it is still next tomorrow.
//   set by hand in a loop  it moves to the next day, and a workout set there moves on in turn, until a
//                          rest day or an open one takes it (#639). The rest would have overwritten it,
//                          and nothing else knows a routine of a later part was due.
//   a fixed weekday        passed over for this date alone.
//
// Taking the override away brings the day's plan back. For a moved workout the note of its old day says
// what that was (day-plans.ts): it stays beside the rest day.
import { comingDay, daysOfLoop } from './coming-days.ts'
import { dropNotes, holdPlans, planDay, plannedSince } from './day-plans.ts'
import { todayISO } from './format.ts'
import { effectiveRoutineIds } from './history.ts'
import { addDays } from './time.ts'
import type { State } from './model.ts'

/** Further than anyone plans by hand: the search for a free day ends here. */
const FAR = 60

const trainedOn = (S: State, iso: string): boolean => (S.workouts ?? []).some(w => w.d === iso)

/** Can `iso` still become a rest day: something is planned on it, and nothing was trained. */
export const canRestOn = (S: State, iso: string, today: string = todayISO()): boolean =>
  !trainedOn(S, iso) && effectiveRoutineIds(S, iso, today).length > 0

/** The routine that was set by hand for a day of the loop before it became a rest day, or null. */
const setBeforeRest = (S: State, iso: string): string | null =>
  (daysOfLoop(S) && S.routines.find(r => plannedSince(S, iso, r.id) != null)?.id) || null

/**
 * What a day marked as rest would train if it were not: the routines to go back to. [] when the
 * day is not marked, has no plan behind the mark, or was trained anyway.
 */
export function plannedWithoutRest(S: State, iso: string, today: string = todayISO()): string[] {
  if (S.dayPlan?.[iso] !== 'rest' || trainedOn(S, iso)) return []
  const { [iso]: _rest, ...others } = S.dayPlan
  const set = setBeforeRest(S, iso)
  return effectiveRoutineIds({ ...S, dayPlan: set ? { ...others, [iso]: set } : others }, iso, today)
}

/** Writes the override of one date, or with undefined takes it away. The note of a planned day stays, for the Undo. */
export function setDayPlan(s: Partial<State>, iso: string, v: string | undefined): void {
  const { [iso]: was, ...rest } = s.dayPlan ?? {}
  if (was !== undefined && was !== v && plannedSince(s, iso, was) != null) holdPlans(s, was)
  s.dayPlan = v === undefined ? rest : { ...rest, [iso]: v }
}

/** The day after `iso` that can take a workout set by hand: a fixed weekday beside the loop keeps its own. */
function dayAfter(S: State, iso: string, today: string): string | null {
  for (let i = 1; i <= FAR; i++) {
    const next = addDays(iso, i)
    if (comingDay(S, next, today).by !== 'weekday') return next
  }
  return null
}

/** Where the workouts go when `iso` becomes a rest day, `[day, routine id]`, the day's own first. */
function movesFor(S: State, iso: string, today: string): [string, string][] {
  const isSet = (day: string) => {
    const { kind, by } = comingDay(S, day, today)
    return kind === 'planned' && by === 'you'
  }
  if (!daysOfLoop(S) || !isSet(iso)) return []
  const moves: [string, string][] = []
  let from = iso
  for (let i = 0; i < FAR; i++) {
    const to = dayAfter(S, from, today)
    if (!to) return []
    moves.push([to, S.dayPlan?.[from] as string])
    if (!isSet(to)) return moves
    from = to
  }
  return []
}

/** What "Rest today" changed: for the message, and to put it back. */
export interface Rested {
  /** The workouts that went to another day, `[day, routine id]`, the day's own first. */
  moves: [string, string][]
  days: [string, string | undefined][]
  notes: Record<string, number>
}

/** Makes `iso` a rest day. A workout set for it by hand in a loop moves on, see above. */
export function restOn(s: State, iso: string, today: string = todayISO()): Rested {
  const moves = movesFor(s, iso, today)
  const touched = [iso, ...moves.map(([day]) => day)]
  const rested: Rested = {
    moves,
    days: touched.map(day => [day, s.dayPlan?.[day]]),
    notes: Object.fromEntries(Object.entries(s.planSince ?? {}).filter(([key]) => touched.includes(key.slice(0, 10))))
  }
  // The last one first, so that no day is written over before its workout has moved.
  for (const [day, id] of [...moves].reverse()) planDay(s, day, id, today)
  setDayPlan(s, iso, 'rest')
  return rested
}

/** Undo: the days restOn changed hold what they held, done or still to do as they were. */
export function undoRest(s: State, { days, notes }: Rested): void {
  for (const [day, was] of days) planDay(s, day, was)
  if (Object.keys(notes).length) s.planSince = { ...s.planSince, ...notes }
}

/** "Train after all": the rest day goes, and a workout that had moved to the next day comes back from it. */
export function trainAfterAll(s: State, iso: string, today: string = todayISO()): void {
  const set = setBeforeRest(s, iso)
  if (!set) return setDayPlan(s, iso, undefined)
  const next = dayAfter(s, iso, today)
  if (next && s.dayPlan?.[next] === set) planDay(s, next, undefined, today)
  dropNotes(s, [[iso, set]])
  planDay(s, iso, set, today)
}
