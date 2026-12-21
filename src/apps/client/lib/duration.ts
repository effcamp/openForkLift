// Durations in whole seconds, as the rest timer stores them (S.restSec, S.restPauseSec, an
// exercise's target.restSec). The picker (components/DurationPicker.tsx) sets them, and every place that shows one goes through fmtDuration, so
// a value off the old 60/90/120/150/180 list ("1:45") reads the same everywhere.
import { t, tn } from '@forklift/core/i18n'

// The rest timer's range: 0 is "no rest timer", 15 minutes the most the picker offers.
export const REST_MAX = 15 * 60
// A rest-pause burst's rest: never 0 (core/history.ts clamps it to 5 s), five minutes at most.
export const REST_PAUSE_MIN = 5
export const REST_PAUSE_MAX = 5 * 60

/** Whole seconds within [min, max]. Anything that is not a number reads as `min`. */
export function clampDuration(sec: unknown, min: number = 0, max: number = REST_MAX): number {
  const n = Math.round(Number(sec))
  if (!Number.isFinite(n)) return min
  return Math.min(max, Math.max(min, n))
}

/** { m, s } for a number of seconds: 90 → { m: 1, s: 30 }. */
export function splitDuration(sec: unknown): { m: number; s: number } {
  const n = Math.max(0, Math.round(Number(sec)) || 0)
  return { m: Math.floor(n / 60), s: n % 60 }
}

/** What the picker offers for one kind of time, all in seconds. */
export interface Times {
  /** The times one tap away. */
  presets: number[]
  /** How far − and + move, as [below this time, by this much], shortest first. */
  steps: [below: number, step: number][]
  /**
   * What one or two typed digits mean: 'sec' seconds, 'min' minutes, 'rest' minutes for one digit
   * ("3" is 3:00) and seconds for two ("45" is 0:45). Three or more are always m:ss ("130" is 1:30).
   */
  digits: 'sec' | 'min' | 'rest'
  /** "Type 130 for 1:30", as what is typed and what it means. */
  example: [typed: string, means: string]
}

const COARSE: Times['steps'] = [
  [180, 15],
  [900, 30],
  [Infinity, 60]
]
const FINE: Times['steps'] = [[60, 5], ...COARSE]
const LONG: Pick<Times, 'digits' | 'example'> = { digits: 'rest', example: ['130', '1:30'] }
const SHORT: Pick<Times, 'digits' | 'example'> = { digits: 'sec', example: ['25', '25s'] }

/** A rest after a set or a round, or before the next exercise. */
export const REST_TIMES: Times = { presets: [60, 90, 120, 150, 180, 240, 300], steps: COARSE, ...LONG }
/** A rest between warm-up sets: light, so shorter. */
export const WARMUP_TIMES: Times = { presets: [30, 45, 60, 90, 120], steps: COARSE, ...LONG }
/** Between the bursts of a rest-pause set. */
export const REST_PAUSE_TIMES: Times = { presets: [10, 15, 20, 30], steps: FINE, ...SHORT }
/** Between the two sides of a set. */
export const SIDE_TIMES: Times = { presets: [5, 10, 15], steps: FINE, ...SHORT }
/** An interval's work or rest, and the rest between stations. */
export const INTERVAL_TIMES: Times = { presets: [10, 15, 20, 30, 40, 45, 60], steps: FINE, ...SHORT }
/** How often an EMOM starts a new interval. */
export const EVERY_TIMES: Times = { presets: [30, 45, 60, 90, 120, 180], steps: COARSE, ...LONG }
/** A whole AMRAP. */
export const CAP_TIMES: Times = {
  presets: [300, 480, 600, 720, 900, 1200],
  steps: [[Infinity, 60]],
  digits: 'min',
  example: ['12', '12:00']
}

/** One step down (-1) or up (1), onto the round times: 1:47 goes up to 2:00 and down to 1:45. */
export function stepDuration(sec: number, dir: 1 | -1, { steps }: Pick<Times, 'steps'>): number {
  // Down from a border takes the smaller step below it: 3:00 goes to 2:45 and up to 3:30.
  const step = (steps.find(([below]) => (dir > 0 ? sec < below : sec <= below)) ?? steps.at(-1) ?? [0, 15])[1]
  return dir > 0 ? (Math.floor(sec / step) + 1) * step : Math.max(0, (Math.ceil(sec / step) - 1) * step)
}

/**
 * A typed time in seconds: "130" or "1:30" is 90, "3" is 180 (see Times.digits), "1:00:00" an hour. Anything between
 * two numbers separates them, as a number pad may have no colon. Null when it holds no number.
 */
export function parseDuration(text: string, digits: Times['digits']): number | null {
  const parts = text.match(/\d+/g)
  if (!parts) return null
  if (parts.length > 2) return (Number(parts[0]) * 60 + Number(parts[1])) * 60 + Number(parts[2])
  if (parts.length > 1) return Number(parts[0]) * 60 + Number(parts[1])
  const only = parts[0]
  const n = Number(only)
  if (only.length > 2) return Math.floor(n / 100) * 60 + (n % 100)
  return digits === 'min' || (digits === 'rest' && only.length === 1) ? n * 60 : n
}

/**
 * The short form a row shows: "45s" under a minute, "1:30" from a minute up, "Off" for 0 when
 * the caller says 0 means off. Digits stay Western, like the rest of the app's numbers.
 */
export function fmtDuration(sec: unknown, { off = null }: { off?: string | null } = {}): string {
  const n = Math.max(0, Math.round(Number(sec)) || 0)
  if (!n && off != null) return off
  if (n < 60) return n + 's'
  const { m, s } = splitDuration(n)
  return m + ':' + String(s).padStart(2, '0')
}

/**
 * What a screen reader says: "1 minute 30 seconds", "45 seconds", "2 minutes". 0 is `off` when
 * given (the rest timer's "Off"), "0 seconds" otherwise.
 */
export function durationText(sec: unknown, { off = null }: { off?: string | null } = {}): string {
  const { m, s } = splitDuration(sec)
  if (!m && !s) return off ?? tn('{0} second', '{0} seconds', 0)
  return [m ? tn('{0} minute', '{0} minutes', m) : null, s ? tn('{0} second', '{0} seconds', s) : null]
    .filter(Boolean)
    .join(' ')
}

/** The rest timer's own wording for a row or a preview: "1:30" or "Off". */
export const fmtRest = (sec: unknown): string => fmtDuration(sec, { off: t('Off') })

/** Where the picker opens for a rest (#735): on the rest of its own, else on the one that applies
 *  without it, so it shows the break you'd actually get instead of sitting on "No timer". */
export const restStartValue = (own: number | undefined, applies: number): number =>
  own != null && own > 0 ? Math.round(own) : applies > 0 ? Math.round(applies) : 0

/** A length of time as a stopwatch shows it: 0:20, 1:00, 12:30, 1:05:00. A time of day is fmtClock (core/format.ts). */
export function fmtStopwatch(sec: unknown): string {
  const n = Math.max(0, Math.round(Number(sec)) || 0)
  const h = Math.floor(n / 3600),
    m = Math.floor((n % 3600) / 60),
    s = n % 60
  const ss = String(s).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}
