// The measuring tape with a button (#552): whether a press is a value for the round. What it takes is one try, as if it was
// typed (measure-round.ts).
//
// Nobody looks at the phone while pressing, so a press that may not be meant is not taken: the same place twice, or the last
// spot's length once more when the round has already gone on to the next one. docs/design/MEASURING.md
import { inTapeRange } from './measure-round.ts'

/** How far, in cm, the tape has to move after a value before it can give another. Taking it off moves it further; a breath
    or a shift on the skin does not. */
export const MOVED_CM = 2
/** A tape that was gone for this long, in ms, may have been taken off meanwhile. */
export const OFF_MS = 5000

export interface TapePress {
  /** As the tape shows it. Around something, the hook is in it already. */
  cm: number
  /** It measures around something, not straight. */
  around: boolean
  /** Not the very first thing heard on a connection: that may be an old press told again. */
  sure: boolean
}
/** Why a press is no value: it set the tape to zero, it was set to zero while pulled out before that, the tape measures
    straight, the number can't be one, it is the first thing heard, or the tape still sits where the last value came from. */
export type NoValue = 'zero' | 'offset' | 'straight' | 'range' | 'first' | 'still'

/** The hook, in cm, is in what the tape shows around something, so its zero may be that. A little more, to be sure. */
const ZERO_CM = 2.5
export const isZero = (cm: number): boolean => cm <= ZERO_CM
/** Pulled out further than this when it was set to zero, all it says from then on is too small by as much. */
const OUT_CM = 5
/** Let in, the tape is at zero for longer than this before its button has been held long enough. */
const JUST_MS = 1500
/** Whether a tape that says it was set to zero was pulled out. `before`: its last length that was not zero, `since`: how
    long ago that was. */
export const zeroedOut = (before: number | null, since: number): boolean =>
  before != null && before > OUT_CM && since < JUST_MS

export const hasMoved = (from: number | null, cm: number): boolean => from == null || Math.abs(cm - from) >= MOVED_CM

/** What is wrong with a press, or null for a value. `taken`: the length of the last value, until the tape has moved.
    `offset`: it was set to zero while pulled out, and not again since. */
export function whyNoValue(
  { cm, around, sure }: TapePress,
  { taken, offset }: { taken: number | null; offset: boolean }
): NoValue | null {
  if (isZero(cm)) return 'zero'
  if (offset) return 'offset'
  if (!around) return 'straight'
  if (!inTapeRange(cm)) return 'range'
  if (!sure) return 'first'
  return hasMoved(taken, cm) ? null : 'still'
}
