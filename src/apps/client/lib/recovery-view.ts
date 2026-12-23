import { FATIGUE_STATES, fatigueHalfLifeOf } from './recovery.ts'
import type { Nudge, Nudges } from './recovery-check-in.ts'
import { fmtClock } from '@forklift/core/format'
import { dateLocale } from '@forklift/core/i18n'

export type FatigueState = 'ready' | 'recovering' | 'fatigued'
/** A tired muscle's way back (recoveryEtas). */
export interface RecoveryEta {
  slug: string
  ms: number
  at: number
  state: FatigueState
}

/**
 * Select the consumer-facing fatigue state for one numeric recovery value.
 * Values below .25 are ready, .25 through .5 are recovering, and values above .5 are fatigued.
 * Keeping this boundary selector in production code prevents views and tests from drifting apart.
 *
 * `value` is the numeric fatigue value from fatigueOf().
 */
export function fatigueStateOf(value: number): FatigueState {
  return value < 0.25 ? FATIGUE_STATES.READY : value <= 0.5 ? FATIGUE_STATES.RECOVERING : FATIGUE_STATES.FATIGUED
}

// Boundaries fatigueStateOf draws: below READY_BELOW the muscle reads ready,
// at or below RECOVERING_BELOW (but above ready) it reads recovering.
export const FATIGUE_READY_BELOW = 0.25
export const FATIGUE_RECOVERING_BELOW = 0.5

/**
 * Milliseconds until a fatigued muscle drops back through the display bands,
 * assuming no new training. Exact, not simulated: after the last stimulus the
 * accumulated volume decays as one exponential with the muscle's own half-life,
 * so the crossing time solves in closed form from the saturation curve.
 *
 * `value` is the current fatigue value from fatigueOf(), in [0, 1); `slug` the drawable muscle
 * (it owns the half-life). Null where already below the band. `nudge` is what the daily check-in does to it
 * (lib/recovery-check-in.ts), which wears off on the way.
 */
export function fatigueRecoveryMs(
  value: unknown,
  slug: string,
  nudge?: Nudge
): { toRecoveringMs: number | null; toReadyMs: number | null } {
  const v = Number(value)
  if (!Number.isFinite(v) || v <= FATIGUE_READY_BELOW) return { toRecoveringMs: null, toReadyMs: null }
  const halfLife = fatigueHalfLifeOf(slug)
  if (!(halfLife > 0)) return { toRecoveringMs: null, toReadyMs: null }
  const v0 = -Math.log(1 - Math.min(nudge?.plain ?? v, 1 - 1e-9))
  const msFor = (target: number): number | null => {
    if (v <= target) return null
    const rest = halfLife * Math.log2(v0 / -Math.log(1 - target))
    // Sore never brings a muscle up into "fatigued", so it doesn't keep one there either.
    if (!nudge || (nudge.byMs > 0 && target >= FATIGUE_RECOVERING_BELOW)) return Math.max(0, rest)
    const nudged = (rest + nudge.byMs) / (1 + nudge.byMs / nudge.leftMs)
    return Math.max(0, nudged < nudge.leftMs ? nudged : rest)
  }
  return { toRecoveringMs: msFor(FATIGUE_RECOVERING_BELOW), toReadyMs: msFor(FATIGUE_READY_BELOW) }
}

/**
 * "in N hours/days" for a recovery duration, in the platform's own
 * words (Intl.RelativeTimeFormat).
 *
 * `ms` is null when already recovered, and so is the result.
 */
export function fmtRecoveryIn(ms: number | null | undefined): string | null {
  if (ms == null || !(ms >= 0)) return null
  const minutes = Math.round(ms / 60000)
  const [n, unit]: [number, Intl.RelativeTimeFormatUnit] =
    minutes < 60
      ? [Math.max(1, minutes), 'minute']
      : minutes < 2880
        ? [Math.max(1, Math.round(minutes / 60)), 'hour']
        : [Math.max(1, Math.round(minutes / 1440)), 'day']
  try {
    return new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'always' }).format(n, unit)
  } catch {
    return `${n} ${unit}`
  }
}

/**
 * When each muscle that is still tired will be ready again (gm-live, 1.4.5): "Chest ready in
 * ~18 h (Thu 7:00 AM)". From the same half-life model as the fatigue map, assuming no new training,
 * soonest first. Only muscles above the ready band; `fatigue` is fatigueOf()'s map, keyed by the
 * drawable muscles (since 1.4.5 the three delt heads and the lats on their own).
 *
 * `fatigue` holds the values by muscle slug, `now` is in ms, `nudges` is the daily check-in's part (lib/recovery-check-in.ts).
 */
export function recoveryEtas(
  fatigue: Readonly<Record<string, number>> | null | undefined,
  now: number,
  nudges: Nudges = {}
): RecoveryEta[] {
  const out: RecoveryEta[] = []
  for (const [slug, value] of Object.entries(fatigue || {})) {
    const { toReadyMs } = fatigueRecoveryMs(value, slug, nudges[slug])
    if (toReadyMs == null || !(toReadyMs > 0)) continue
    out.push({ slug, ms: toReadyMs, at: now + toReadyMs, state: fatigueStateOf(value) })
  }
  return out.sort((a, b) => a.ms - b.ms || a.slug.localeCompare(b.slug))
}

/**
 * "~18 h" or "~3 d": a recovery duration short and approximate, in the platform's own unit words
 * (Intl.NumberFormat unit style). Hours up to two days, then days.
 */
export function fmtRecoveryShort(ms: number | null | undefined): string | null {
  if (ms == null || !(ms >= 0)) return null
  const hours = ms / 3600000
  const [n, unit] =
    hours < 1
      ? [Math.max(1, Math.round(ms / 60000)), 'minute']
      : hours < 48
        ? [Math.max(1, Math.round(hours)), 'hour']
        : [Math.max(2, Math.round(hours / 24)), 'day']
  try {
    return '~' + new Intl.NumberFormat(dateLocale(), { style: 'unit', unit, unitDisplay: 'narrow' }).format(n)
  } catch {
    return `~${n} ${unit[0]}`
  }
}

/**
 * The moment itself, the way a person plans with it: "Thu 7:00 AM", or just "7:00 AM" when it is
 * still today. Rounded to the quarter hour, since the model is not that precise either.
 */
export function fmtReadyAt(at: number, now: number = Date.now()): string | null {
  if (!Number.isFinite(at)) return null
  const q = 15 * 60000
  const d = new Date(Math.round(at / q) * q)
  const sameDay = new Date(now).toDateString() === d.toDateString()
  const time = fmtClock(d.getTime())
  return sameDay ? time : d.toLocaleDateString(dateLocale(), { weekday: 'short' }) + ' ' + time
}
