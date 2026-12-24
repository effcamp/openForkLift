// The trend behind readings that jump about (body weight, the scale's body fat): an exponentially
// smoothed average. One copy for the weight charts, the weekly check-in and the food and weight
// comparison. The charts (trendAlong) begin it at the middle of the first week, the check-in at the first weigh-in.
import type { ISODate } from './model.ts'
import { daysBetween } from './time.ts'

/** How much of the way a reading a day after the last one pulls the trend. */
const ALPHA = 0.1
/** A single weigh-in further off the trend than this share of it (water, travel) counts as this far. */
export const WEIGHT_CLAMP = 0.025
/** The same for body fat in percent, which a scale reads far less steadily: 3 points at 20 %. */
export const FAT_CLAMP = 0.15

/** The same for one some days after the last: a gap of n days counts as n steps. */
const pullAfter = (days: number): number => 1 - Math.pow(1 - ALPHA, Math.max(1, days))
/** The clamp after some days: as much again for each week off. In a day only water moves, in months a body does, and with the
    clamp of a day the trend would be kilos off for weeks after a long break (#587). */
const clampAfter = (days: number, clamp: number): number => clamp * (1 + (Math.max(1, days) - 1) / 7)

/**
 * The trend on each of some consecutive days; `null` before the first reading. 10 % a day: a gap of
 * n days counts as n steps, so the trend catches up after it, and a day without a reading keeps the
 * trend it had. It begins at the first reading, or at `start`.
 */
export function trendOf(
  days: readonly (number | null | undefined)[],
  clamp: number = WEIGHT_CLAMP,
  start?: number
): (number | null)[] {
  let trend: number | null = null
  let last = 0
  return days.map((v, i) => {
    if (v !== undefined && v !== null) {
      if (trend === null) trend = start ?? v
      else {
        const most = clampAfter(i - last, clamp) * trend
        trend += pullAfter(i - last) * Math.max(-most, Math.min(most, v - trend))
      }
      last = i
    }
    return trend
  })
}

/** The middle one of some values; of an even number, the mean of the two in the middle. */
export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2
}

/** The readings of the first seven days, which say where a line begins. */
export const firstWeek = <T extends { d: ISODate }>(readings: readonly T[]): T[] =>
  readings.filter(r => daysBetween(readings[0]?.d ?? r.d, r.d) < 7)

/**
 * The trend at each of some readings in order of day (a gap between two counts as its days), as the charts draw it. It begins
 * at the middle one of the first week's readings: from the very first one, an odd morning would keep the line under or over
 * all others for weeks, and draw a climb where there is none.
 */
export function trendAlong(
  readings: readonly { d: ISODate; v: number | null }[],
  clamp: number = WEIGHT_CLAMP
): number[] {
  const first = readings[0]?.d
  if (!first) return []
  const days: (number | null)[] = []
  const at = readings.map(r => {
    const i = Math.max(daysBetween(first, r.d), days.length - 1)
    while (days.length < i) days.push(null)
    days[i] = r.v
    return i
  })
  const start = median(firstWeek(readings).flatMap(r => r.v ?? []))
  const trend = trendOf(days, clamp, start)
  return at.map((i, n) => trend[i] ?? readings[n]?.v ?? 0)
}

/** Which of some readings in order of day makes up most of the trend at the last of them: the first one after a gap, or the
    very first while there are few. */
export function heaviest(readings: readonly { d: ISODate }[]): number {
  let best = 0
  let most = 0
  let rest = 1
  for (let i = readings.length - 1; i >= 0 && rest > most; i--) {
    const at = readings[i]
    const before = readings[i - 1]
    const pull = at && before ? pullAfter(daysBetween(before.d, at.d)) : 1
    if (rest * pull > most) {
      most = rest * pull
      best = i
    }
    rest *= 1 - pull
  }
  return best
}
