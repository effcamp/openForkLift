// How far a tape can be off, and whether two values of a spot differ by more than that (#552). Nothing that lies inside is
// called a change, here or in what an assistant is told (services/mcp/tools.ts).
//
// A value is off by two things: by the hand, which another try the same day shows, and by the day, which it can't show (a
// meal, a breath, the tape a finger higher than last month). More tries make the first smaller, never the second.
//
// Where the figures come from: docs/design/MEASURING.md, "Is it a change?"
import { MEASUREMENT_FIELDS, builtinUnit, isOwnField, measurementValue } from './measurements.ts'
import { entryOf, SPOT_GROUPS, triesOf, type RoundState } from './measure-round.ts'
import type { ISODate } from './model.ts'

/** Two standard deviations, in cm: that of one try among others of the same day, and that of what the day does to all of them. */
interface Figures {
  hand: number
  day: number
}
const TRUNK: Figures = { hand: 1.9, day: 0.9 }
const SMALL: Figures = { hand: 0.6, day: 0.3 }
const CALF: Figures = { hand: 1.1, day: 0.4 }
const START: Record<string, Figures | undefined> = {
  neck: SMALL,
  shoulders: TRUNK,
  chest: TRUNK,
  waist: TRUNK,
  abdomen: TRUNK,
  hips: { hand: 1, day: 0.5 },
  thigh: { hand: 1.6, day: 0.5 },
  calf: CALF,
  upperArm: CALF,
  upperArmFlexed: CALF,
  forearm: SMALL,
  wrist: SMALL,
  ankle: SMALL
}
/** The figures to start from; none for what is no tape's, or a field of one's own: nobody knows its error. */
function startOf(key: string): Figures | null {
  const own = key.startsWith('other:')
  if (own ? !isOwnField(key.slice(6)) : builtinUnit(key) || !MEASUREMENT_FIELDS.some(f => f.key === key)) return null
  return START[key.replace('other:', '').replace(/(Left|Right)$/, '')] ?? null
}

/** So many repeats have to be there before somebody's own count, and so many of the latest do. */
export const ENOUGH_REPEATS = 10
const LATEST_REPEATS = 20

/** The spread of somebody's own tries at a spot, left and right together; null while there are too few. A second try is one
    repeat, a third another. */
function ownHand(S: RoundState, key: string): number | null {
  const keys = SPOT_GROUPS.find(g => g.keys.includes(key))?.keys ?? []
  let repeats = 0
  let squares = 0
  const rounds = Object.entries(S.measureRounds ?? {}).sort(([a], [b]) => b.localeCompare(a))
  for (const [day, round] of rounds) {
    if (repeats >= LATEST_REPEATS) break
    for (const k of keys) {
      if ((round?.spots?.[k]?.tries?.length ?? 0) < 2) continue
      const tries = triesOf(S, day, k)
      if (tries.length < 2) continue
      const mean = tries.reduce((sum, n) => sum + n, 0) / tries.length
      squares += tries.reduce((sum, n) => sum + (n - mean) ** 2, 0)
      repeats += tries.length - 1
    }
  }
  return repeats >= ENOUGH_REPEATS ? Math.sqrt(squares / repeats) : null
}

export interface SpotError extends Figures {
  /** Whether `hand` is from somebody's own tries. */
  own: boolean
}
/** The error of one try at a spot; null where nobody knows. */
export function errorOf(S: RoundState, key: string): SpotError | null {
  const start = startOf(key)
  if (!start) return null
  const hand = ownHand(S, key)
  return { hand: hand ?? start.hand, day: start.day, own: hand !== null }
}

// All of the hand's variance is left in one try, and half in the average of two. The middle one of three is no better: a third
// is only asked for when two were apart.
const varianceOf = (S: RoundState, key: string, day: ISODate, e: SpotError): number =>
  e.day ** 2 + e.hand ** 2 * (triesOf(S, day, key).length > 1 ? 0.5 : 1)

/** Two values of a spot that did not change are less than this many standard deviations of their difference apart, 19 times
    out of 20. */
const SURE = 1.96
const tenth = (n: number): number => Math.round(n * 10) / 10

/** Half the height of the band around a day's value, in cm: made for comparing two days, not for where the true value is. Where the bands of two days touch, they don't differ by more than
    the error. */
export const bandOf = (S: RoundState, key: string, day: ISODate, e: SpotError): number =>
  SURE * Math.sqrt(varianceOf(S, key, day, e) / 2)

export interface MeasuredChange {
  from: { d: ISODate; value: number }
  to: { d: ISODate; value: number }
  /** In cm, and so is `limit`: the largest difference that measuring alone may make. */
  cm: number
  limit: number
  /** Whether there is a change at all, as far as a tape can tell. */
  beyond: boolean
  own: boolean
}
/** What became of a spot between two days; null when one of them has no value or nobody knows the error. */
export function changeBetween(
  S: RoundState,
  key: string,
  from: ISODate,
  to: ISODate,
  e: SpotError | null = errorOf(S, key)
): MeasuredChange | null {
  const [a, b] = [measurementValue(entryOf(S, from), key), measurementValue(entryOf(S, to), key)]
  if (!e || a == null || b == null || from === to) return null
  const cm = tenth(b - a)
  const limit = tenth(SURE * Math.sqrt(varianceOf(S, key, from, e) + varianceOf(S, key, to, e)))
  return { from: { d: from, value: a }, to: { d: to, value: b }, cm, limit, beyond: Math.abs(cm) > limit, own: e.own }
}
