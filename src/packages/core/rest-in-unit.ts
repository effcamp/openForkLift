// The rest a ticked set earns before the next one of its exercise or superset, from everything that may
// say so. The rest timer (the app's after-tick.ts) and the time left (time-left.ts) both ask here, so
// the header counts with the rests you really get.
import { modeOf, setSpanAt } from './history.ts'
import type { Entry, State } from './model.ts'
import { pyramidRestFor } from './pyramid.ts'
import { defaultRest } from './rest-defaults.ts'
import { ownSetRest, restSecFor, transitionRestFor, warmupRestSecFor } from './supersetFlow.ts'

/** The pause between the left and the right side of one timed per-side set: long enough to turn over,
 *  far shorter than the rest the set earns once both sides are held. */
export const SWITCH_SIDES_SEC = 10

/** The rest picked for this one set in its menu (#609), on the first row of the set; null for none. */
export const pickedSetRest = (entry: Pick<Entry, 'sets'> | undefined, i: number): number | null =>
  entry ? ownSetRest(entry.sets[setSpanAt(entry.sets, i)[0]]) : null

/** The rest in seconds after set `i` of entry `idx`, with more of its unit to come; 0 is no timer. */
export function restInUnit(
  S: Partial<State>,
  entries: readonly Entry[],
  unit: readonly number[],
  idx: number,
  i: number
): number {
  const e = entries[idx]
  // A set given its own rest in its menu keeps it, whatever the exercise would rest.
  const own = pickedSetRest(e, i)
  if (own !== null) return own
  // A pyramid set may carry its own rest, standing in for the exercise's (pyramidRestFor). Else the
  // exercise's own, the default for a main lift or an accessory, and the longest of a superset's (issue #10).
  const setRest = { idx, sec: pyramidRestFor(e?.target, e?.sets, i) }
  const rest = restSecFor(entries, unit, (id, cfg) => defaultRest(S, id, cfg), setRest)
  // A warm-up ramp set may rest shorter than a work set (the exercise's warmupRestSec, else the
  // profile's); the last ramp set, into the first work set, still gets the working rest.
  return warmupRestSecFor(e, i, rest, S.warmupRestSec)
}

/**
 * The rest from a unit into the next exercise (transitionRestFor), null for "like the work sets". The profile's
 * is not for cardio, which rests only when that was set for it.
 */
export function restIntoNext(S: Partial<State>, entries: readonly Entry[], unit: readonly number[]): number | null {
  const cardio = unit.every(idx => modeOf({ ...entries[idx]?.target, id: entries[idx]?.id }) === 'cardio')
  return transitionRestFor(entries, unit, cardio ? null : S.nextRestSec)
}
