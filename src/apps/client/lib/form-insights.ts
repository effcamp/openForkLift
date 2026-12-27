// Daily form insights (v1.4.5, gm-insights): how the days with something wrong, and the ones after a bad night, compare with
// all the others in how the workout went. Patterns, not proof: the card says how many
// workouts are on each side, says when a gap could just be chance, and shows nothing until there is
// enough to compare (MIN_GROUP workouts on each side, MIN_TOTAL in all).
//
// How a workout "went", three ways, each against your own recent normal so that a light day and a
// heavy day of a different routine can be compared:
//   strength  each exercise's best estimated 1RM in the session (core/onerm.ts bestSetOf) over the
//             median of its last five sessions before it, averaged over the session's exercises
//             (one with fewer than two sessions before it is left out);
//   volume    the session's volume over the median of the last five sessions of the same routine;
//   effort    the mean reps in reserve of the rated work sets (lib/effort.ts rirOf).
//
// What a day "was" (sideOf): what the check-in says is wrong (lib/daily-form.ts), against every other workout. A day without an
// answer is one of the others while the check-in was on, and unknown otherwise; the middle answers of before #631 are on
// neither side. A night is what was said of it, else the hours from the phone's health store (lib/vitals.ts), bad under
// GOOD_NIGHT_H. An easy session, and a day the check-in made lighter before #549, is left out
// of every comparison: it was easier on purpose. Pure, and nothing here is sent anywhere.
import { isEasy } from '@forklift/core/cut-sets'
import { workoutDay, sessionVolume } from '@forklift/core/history'
import { bestSetOf, formulaOf } from '@forklift/core/onerm'
import { isCardio } from '@forklift/core/exercises'
import { isWarmupRow } from '@forklift/core/workout-model'
import { rirOf } from './effort.ts'
import { THINGS, formOf, isAnswered, saidSleep, sayOf, wasOn } from './daily-form.ts'
import { sleepHoursOn, type VitalsStore } from './vitals.ts'
import type { DayForm, Thing } from './daily-form.ts'
import type { State, Workout } from '@forklift/core/model'

type Profile = State | null | undefined
type Vitals = Partial<VitalsStore> | null | undefined
/** A workout's reading, oldest first; each figure null when it cannot be told. */
export interface Performance {
  id: Workout['id']
  d: string
  strength: number | null
  volume: number | null
  effort: number | null
}
export type Metric = 'strength' | 'volume' | 'effort'
/** 'any': something of the check-in was wrong, a night slept badly included. */
export type Factor = Thing | 'sleep' | 'any'
/** One comparison: see formInsights. */
export interface Insight {
  factor: Factor
  metric: Metric
  diff: number
  wrong: { n: number; mean: number }
  other: { n: number; mean: number }
  flat: boolean
  confidence: 'chance' | 'maybe' | 'consistent'
  t: number
}
export interface InsightOpts {
  vitals?: Vitals
  perf?: Performance[]
}

export const MIN_GROUP = 5
export const MIN_TOTAL = 14
/** From how many hours a measured night is no bad one. */
export const GOOD_NIGHT_H = 7
const LOOKBACK = 5
// Gaps smaller than these read as "about the same".
const FLAT_PCT = 2
const FLAT_RIR = 0.3

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}
const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
const variance = (xs: readonly number[]) => {
  const m = mean(xs)
  return xs.length > 1 ? xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1) : 0
}

// Only workouts with a day (workoutDay non-null) get through.
const sorted = (S: Profile): Workout[] =>
  (Array.isArray(S?.workouts) ? S.workouts : [])
    .filter(w => w && workoutDay(w))
    .sort((a, b) =>
      workoutDay(a)! < workoutDay(b)!
        ? -1
        : workoutDay(a)! > workoutDay(b)!
          ? 1
          : (Number(a.start) || 0) - (Number(b.start) || 0)
    )

// The routines a workout followed, as one key; 'free' for none.
const routineKey = (w: Workout): string =>
  ([] as unknown[])
    .concat(w.routineIds || w.routineId || [])
    .filter(Boolean)
    .sort()
    .join('+') || 'free'

/** Per workout, oldest first: { id, d, strength, volume, effort }, each null when it cannot be told. */
export function workoutPerformance(S: Profile): Performance[] {
  const formula = formulaOf(S)
  const exHist = new Map<string, number[]>() // exercise id -> recent best estimates
  const volHist = new Map<string, number[]>() // routine key -> recent volumes
  const out: Performance[] = []
  for (const w of sorted(S)) {
    if (isEasy(w)) continue
    const ratios: number[] = []
    const seen = new Set()
    for (const e of Array.isArray(w.entries) ? w.entries : []) {
      if (!e || typeof e.id !== 'string' || seen.has(e.id) || isCardio(e.id)) continue
      const best = bestSetOf(e, formula)
      if (!best) continue
      seen.add(e.id)
      const prev = exHist.get(e.id) || []
      if (prev.length >= 2) ratios.push(best.est / median(prev))
      exHist.set(e.id, [...prev, best.est].slice(-LOOKBACK))
    }
    const key = routineKey(w)
    const vol = sessionVolume(w, S)
    const prevVol = volHist.get(key) || []
    const volume = vol > 0 && prevVol.length >= 2 ? vol / median(prevVol) : null
    if (vol > 0) volHist.set(key, [...prevVol, vol].slice(-LOOKBACK))
    const rirs = (w.entries || [])
      .flatMap(e => (e?.sets || []).filter(s => s && s.done && !isWarmupRow(s)).map(rirOf))
      .filter(r => r != null)
    out.push({
      id: w.id,
      d: workoutDay(w)!,
      strength: ratios.length ? mean(ratios) : null,
      volume,
      effort: rirs.length ? mean(rirs) : null
    })
  }
  return out
}

export const FACTORS: readonly Factor[] = ['any', 'sleep', ...THINGS]
export const METRICS: Metric[] = ['strength', 'volume', 'effort']

type Side = 'wrong' | 'other' | null
const side = (say: ReturnType<typeof sayOf>): Side => (say === 'wrong' ? 'wrong' : say === 'fine' ? 'other' : null)

// Which side of the comparison the day is on, or null for neither. `f` is its check-in, and `on` whether a day without an
// answer counts as fine.
function sideOf(factor: Factor, f: DayForm | null, on: boolean, vitals: Vitals, d: string): Side {
  if (factor === 'any') {
    const said = isAnswered(f) ? [...THINGS.map(k => f[k]), saidSleep(f)].map(sayOf).filter(x => x != null) : []
    if (said.includes('wrong')) return 'wrong'
    return said.includes('between') || (!said.length && !on) ? null : 'other'
  }
  const own = !f ? null : factor === 'sleep' ? saidSleep(f) : f[factor]
  if (own != null) return side(sayOf(own))
  if (factor !== 'sleep') return on ? 'other' : null
  const hours = sleepHoursOn(vitals, d) ?? f?.sleepHours
  return hours == null ? null : hours < GOOD_NIGHT_H ? 'wrong' : 'other'
}

// The readings of one kind on each side.
function sidesOf(S: Profile, factor: Factor, metric: Metric, perf: readonly Performance[], vitals: Vitals) {
  const out = { wrong: [] as number[], other: [] as number[] }
  for (const p of perf) {
    const v = p[metric]
    if (v == null) continue
    const f = formOf(S, p.d)
    if (f?.lighter) continue
    const at = sideOf(factor, f, wasOn(S, p.d), vitals, p.d)
    if (at) out[at].push(v)
  }
  return out
}

// The sessions with something wrong against the rest: the difference, and how sure it is.
function compare(factor: Factor, metric: Metric, wrong: number[], other: number[]): Insight {
  const mw = mean(wrong),
    mo = mean(other)
  const se = Math.sqrt(variance(wrong) / wrong.length + variance(other) / other.length)
  const tStat = se > 0 ? Math.abs(mw - mo) / se : mw === mo ? 0 : Infinity
  const diff = metric === 'effort' ? Math.round((mw - mo) * 10) / 10 : Math.round((mw / mo - 1) * 1000) / 10
  return {
    factor,
    metric,
    diff,
    wrong: { n: wrong.length, mean: mw },
    other: { n: other.length, mean: mo },
    flat: Math.abs(diff) < (metric === 'effort' ? FLAT_RIR : FLAT_PCT),
    confidence: tStat >= 2 ? 'consistent' : tStat >= 1 ? 'maybe' : 'chance',
    t: tStat
  }
}

/**
 * The comparisons there is enough data for, most telling first:
 *   [{ factor, metric, wrong: { n, mean }, other: { n, mean }, diff, flat, confidence }]
 * `diff` is in percent for strength and volume (the days with something wrong over the others, minus one) and in reps
 * in reserve for effort (those days minus the others: more means the sets felt easier). `confidence`
 * is 'chance' (the gap is within the day-to-day noise), 'maybe' or 'consistent', from a plain
 * two-sample t statistic; `flat` is a gap too small to mention as one.
 */
export function formInsights(S: Profile, { vitals = null, perf = workoutPerformance(S) }: InsightOpts = {}): Insight[] {
  const out: Insight[] = []
  for (const metric of METRICS) {
    const things = new Set<number>()
    // 'any' last: when it is the very days of one thing, it says nothing more.
    for (const factor of [...FACTORS].reverse()) {
      const { wrong, other } = sidesOf(S, factor, metric, perf, vitals)
      if (factor === 'any' && things.has(wrong.length)) continue
      if (factor !== 'sleep') things.add(wrong.length)
      if (wrong.length < MIN_GROUP || other.length < MIN_GROUP || wrong.length + other.length < MIN_TOTAL) continue
      out.push(compare(factor, metric, wrong, other))
    }
  }
  return out.sort((a, b) => Number(a.flat) - Number(b.flat) || b.t - a.t)
}

/** How far the data is from the first comparison: the workouts on each side of the one that is closest to it. */
export function insightProgress(
  S: Profile,
  { vitals = null, perf = workoutPerformance(S) }: InsightOpts = {}
): {
  wrong: number
  other: number
} {
  let best = { wrong: 0, other: 0 },
    most = -1
  for (const metric of ['strength', 'volume'] as const)
    for (const factor of FACTORS) {
      const { wrong, other } = sidesOf(S, factor, metric, perf, vitals)
      const has =
        Math.min(wrong.length, MIN_GROUP) +
        Math.min(other.length, MIN_GROUP) +
        Math.min(wrong.length + other.length, MIN_TOTAL)
      if (has > most) {
        most = has
        best = { wrong: wrong.length, other: other.length }
      }
    }
  return best
}
