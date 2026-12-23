// "Easy session" (issue #549) for the app: the rule is core/easy-session.ts, and with minutes "Short on time" goes over
// what it left (lib/short-session.ts).
import { hasOpenSets } from '@forklift/core/cut-sets'
import { easeEntry, easySession } from '@forklift/core/easy-session'
import type { Entry, State, Workout } from '@forklift/core/model'
import { clocked, shortStart } from './short-session.ts'

/** The easy version of a session about to start, all of it or in the minutes there are. */
export function easyStart<E extends Entry>(S: Partial<State>, entries: readonly E[], minutes: number | null): E[] {
  const easy = easySession(S, entries, { clocked })
  return minutes ? shortStart(S, easy, minutes) : easy
}

/** A running workout's exercises, with what is still open made easy. */
export const easyRest = (S: Partial<State>, active: Workout): Entry[] => easySession(S, active.entries, { clocked })

/** Whether a running workout has something left that isn't easy yet. */
export const canMakeEasy = (active: Workout): boolean => active.entries.some(e => e.easy !== true && hasOpenSets(e))

/** The exercise that takes the place of `was`: easy too, where that one was. */
export const easyAsWas = <E extends Entry>(S: Partial<State>, built: E, was: Entry): E =>
  was.easy === true ? easeEntry(S, built) : built

/** A running exercise whose rows were built again from the plan (in place): easy again, where it was. */
export function easeAgain(S: Partial<State>, entry: Entry): void {
  if (entry.easy !== true) return
  delete entry.easy
  delete entry.optional
  delete entry.cut
  Object.assign(entry, easeEntry(S, entry), { easy: true })
}
