// "Short on time" (issue #476) for the app: the rule is core/short-session.ts, the minutes are lib/time-left.ts.
import { isSkipped } from '@forklift/core/cut-sets'
import type { Entry, State, Workout } from '@forklift/core/model'
import { SHORT_CHOICES, shortSession } from '@forklift/core/short-session'
import { circuitOf, type Run } from './circuit.ts'
import { sessionMinutes, timeLeft } from './time-left.ts'

/** Whether a superset runs on the clock. */
export const clocked = (entries: Entry[], unit: readonly number[]): boolean =>
  !!circuitOf(entries, unit, { onTarget: true })

/** The short version of a session about to start, for the minutes there are. */
export const shortStart = <E extends Entry>(S: Partial<State>, entries: readonly E[], minutes: number): E[] =>
  shortSession(S, entries, { minutes, estimate: all => sessionMinutes(S, all), clocked })

/** The minutes a running workout still takes with `entries` for its exercises. */
export const minutesLeft = (S: Partial<State>, active: Workout, entries: readonly Entry[], run: Run | null): number =>
  Math.round((timeLeft(S, { ...active, entries: [...entries] }, { run }) ?? 0) / 60000)

/** What is still open of a running workout, made to fit the minutes left. */
export const shortRest = (S: Partial<State>, active: Workout, minutes: number, run: Run | null): Entry[] =>
  shortSession(S, active.entries, { minutes, estimate: all => minutesLeft(S, active, all, run), clocked })

/** The minutes "Short on time" is switched on at, or null while it is off. */
export const shortOnAt = (S: Partial<State> | null | undefined): number | null => {
  const min = Number(S?.shortMin)
  return SHORT_CHOICES.includes(min) ? min : null
}

/** One exercise taken out by hand, or put back. */
export const withOut = <E extends Entry>(entry: E, out: boolean): E => {
  if (out === isSkipped(entry)) return entry
  if (out) return { ...entry, skipped: true }
  const { skipped: _skipped, ...back } = entry
  return back as E
}
