// Lift's history calendar (issue #369): the days it shows, the workouts on them, and the colour of
// each routine's dot. Days are 'YYYY-MM-DD' strings throughout (core/time.ts).
import { workoutDay } from '@forklift/core/history'
import { addDays, startOfWeek } from '@forklift/core/time'
import { REST, sequenceOf } from '@forklift/core/rotation'
import type { Routine, State, Workout } from '@forklift/core/model'

const pad = (n: number) => String(n).padStart(2, '0')

/** The week before this one, and this one. */
export function twoWeeks(today: string, weekStart: number): string[] {
  const from = addDays(startOfWeek(today, weekStart), -7)
  return Array.from({ length: 14 }, (_, i) => addDays(from, i))
}

/** The days of a 'YYYY-MM' month. */
export function monthDays(month: string): string[] {
  const days: string[] = []
  for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) days.push(d)
  return days
}

/** A 'YYYY-MM' month some months on, or back. */
export function addMonths(month: string, n: number): string {
  const [y = 0, m = 1] = month.split('-').map(Number)
  const at = y * 12 + (m - 1) + n
  return `${Math.floor(at / 12)}-${pad((at % 12) + 1)}`
}

/** The workouts of each day, in the order they are stored. */
export function workoutsByDay(workouts: readonly Workout[]): Map<string, Workout[]> {
  const byDay = new Map<string, Workout[]>()
  for (const w of workouts) {
    const day = workoutDay(w)
    if (!day) continue
    const had = byDay.get(day)
    if (had) had.push(w)
    else byDay.set(day, [w])
  }
  return byDay
}

/** The routines a workout was done from: none for a freestyle one. */
export const routinesOf = (w: Workout): string[] =>
  w.routineIds?.length ? w.routineIds : w.routineId ? [w.routineId] : []

/** When each routine was last done. */
export function lastDone(byDay: ReadonlyMap<string, readonly Workout[]>): Map<string, string> {
  const last = new Map<string, string>()
  for (const [day, list] of byDay)
    for (const id of list.flatMap(routinesOf)) if (day > (last.get(id) ?? '')) last.set(id, day)
  return last
}

// Roles of the theme. An accent replaces the role it looks like (theme/themes.ts), all but these
// two, so the one that is the accent already is passed over.
const DOTS = ['acc', 'blue', 'green', 'orange', 'teal', 'pink']
/** A freestyle workout, a deleted routine, or one more than there are colours. */
export const OTHER_DOT = 'var(--label-3)'

/** The routines of the plan: the loop's in its order, or the week's. */
function plannedIds(S: State): string[] {
  const loop = sequenceOf(S).filter(id => id !== REST)
  return loop.length ? loop : Object.values(S.week ?? {}).flatMap(ids => ids ?? [])
}

/** A colour for each routine, the planned ones first, as long as there are colours. */
export function routineDots(S: State): Map<string, string> {
  const planned = new Set(plannedIds(S))
  const ids = [...planned, ...S.routines.map((r: Routine) => r.id)]
  const known = new Set(S.routines.map((r: Routine) => r.id))
  const colours = DOTS.filter(c => c !== S.accent)
  const own = [...new Set(ids)].filter(id => known.has(id)).slice(0, colours.length)
  return new Map(own.map((id, i) => [id, `var(--${colours[i]})`]))
}

/** The routines the key names: those planned, and those done on a day in sight. */
export function keyRoutines(S: State, dots: ReadonlyMap<string, string>, shown: readonly Workout[]): Routine[] {
  const ids = new Set([...plannedIds(S), ...shown.flatMap(routinesOf)])
  return [...dots.keys()].filter(id => ids.has(id)).flatMap(id => S.routines.find((r: Routine) => r.id === id) ?? [])
}

/** The dot of a workout: its first routine's that has a colour. */
export const dotOf = (w: Workout, dots: ReadonlyMap<string, string>): string =>
  routinesOf(w)
    .map(id => dots.get(id))
    .find(Boolean) ?? OTHER_DOT
