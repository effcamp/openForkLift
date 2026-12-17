// Adaptive expenditure: how much energy someone really burns, worked out from what they eat and
// how their weight moves. Energy balance, no machine learning: expenditure = intake - stored change,
// with 7700 kcal per kg for gain and loss alike. The building blocks are public (Hacker's Diet trend
// weight, MacroFactor's published rules: a weekly update needs 4 logged days out of 7, unlogged days
// are not zero, moves are smoothed); the constants are our own and tested against simulated data.

import { trendOf } from '@forklift/core/weight-trend'

export const KCAL_PER_KG = 7700
const WINDOW = 21 // days of intake and trend slope behind each estimate
const MIN_COMPLETE_IN_WEEK = 4
const MIN_COMPLETE_IN_WINDOW = 7
const GAIN = 1 / 28 // trust a day of good data adds
const FADE = 1 / 42 // trust a day without any takes away: after a month's gap the old number is a guess again

export interface ExpDay {
  date: string
  /** kcal eaten, only for days the person logged completely */
  intake?: number
  weightKg?: number
}

export interface ExpPoint {
  date: string
  /** smoothed body weight, null before the first weigh-in */
  trendKg: number | null
  /** estimated daily expenditure, kcal */
  tdee: number
  /** true when this day's data moved the estimate */
  updated: boolean
  /** 0..1: how much of the estimate came from real data by then */
  confidence: number
}

export interface ExpResult {
  points: ExpPoint[]
  /** the estimate today, rounded */
  tdee: number
  /** 0..1: how much of it comes from real data rather than the starting guess */
  confidence: number
  /** what went into the last update, for "why it changed" */
  basis: { days: number; completeDays: number; weighIns: number; meanIntake: number | null; trendChangeKg: number | null; /** what this window alone says, before smoothing */ observed: number } | null
}

const DAY = 86_400_000
const dayIndex = (iso: string) => Math.floor(Date.parse(iso + 'T12:00:00Z') / DAY)

/** OLS slope of points (x in days). */
function slope(pts: { x: number; y: number }[]): number {
  const n = pts.length
  if (n < 2) return 0
  const mx = pts.reduce((a, p) => a + p.x, 0) / n
  const my = pts.reduce((a, p) => a + p.y, 0) / n
  let num = 0
  let den = 0
  for (const p of pts) {
    num += (p.x - mx) * (p.y - my)
    den += (p.x - mx) ** 2
  }
  return den ? num / den : 0
}

/**
 * Trend weight: an exponentially smoothed average (10 % a day). A gap of n days counts as n steps,
 * and a single weigh-in more than 2.5 % off the trend (water, travel) is clamped.
 */
export function trendWeights(days: { date: string; weightKg?: number }[]): (number | null)[] {
  return trendOf(days.map((d) => d.weightKg))
}

/**
 * Runs day by day from `prior` (the starting guess, e.g. Mifflin-St Jeor times activity).
 * `days` must be consecutive dates, oldest first; missing data is simply absent.
 */
export function estimateExpenditure(days: ExpDay[], prior: number): ExpResult {
  const trend = trendWeights(days)
  let tdee = prior
  let evidence = 0
  let basis: ExpResult['basis'] = null
  const points: ExpPoint[] = days.map((d, i) => {
    const from = Math.max(0, i - WINDOW + 1)
    const win = days.slice(from, i + 1)
    const complete = win.filter((x) => x.intake !== undefined)
    const week = days.slice(Math.max(0, i - 6), i + 1).filter((x) => x.intake !== undefined).length
    // the slope comes from the weigh-ins themselves (the smoothed trend lags weeks behind a steady
    // change); each is clamped to 2.5 % around the trend so one odd morning cannot swing it
    const pts = win
      .map((x, j) => ({ x: j, w: x.weightKg, t: trend[from + j] }))
      .filter((p): p is { x: number; w: number; t: number } => p.w !== undefined && p.t !== null)
      .map((p) => ({ x: p.x, y: Math.max(p.t * 0.975, Math.min(p.t * 1.025, p.w)) }))
    const weighIns = pts.length
    const span = weighIns ? pts[weighIns - 1].x - pts[0].x : 0
    let updated = false
    if (week >= MIN_COMPLETE_IN_WEEK && complete.length >= MIN_COMPLETE_IN_WINDOW && weighIns >= 3 && span >= 10) {
      const meanIntake = complete.reduce((a, x) => a + x.intake!, 0) / complete.length
      const kgPerDay = slope(pts)
      const observed = meanIntake - kgPerDay * KCAL_PER_KG
      // trust grows with complete days; any single day moves the estimate by at most 1 %
      evidence = Math.min(1, evidence + GAIN)
      const k = 0.1 * Math.min(1, complete.length / 14)
      const step = Math.max(-0.01 * tdee, Math.min(0.01 * tdee, k * (observed - tdee)))
      tdee += step
      updated = true
      basis = { days: win.length, completeDays: complete.length, weighIns, meanIntake: Math.round(meanIntake), trendChangeKg: Math.round(kgPerDay * span * 100) / 100, observed: Math.round(observed) }
    } else evidence = Math.max(0, evidence - FADE)
    return { date: d.date, trendKg: trend[i] === null ? null : Math.round(trend[i]! * 100) / 100, tdee: Math.round(tdee), updated, confidence: Math.round(evidence * 100) / 100 }
  })
  return { points, tdee: Math.round(tdee), confidence: Math.round(evidence * 100) / 100, basis }
}

/** An average day so far, to play days through that have not happened: what was eaten on average, at the weight now. */
export function typicalDay(days: ExpDay[], prior: number): { intake: number; weightKg: number } {
  const eaten = days.flatMap((d) => d.intake ?? [])
  return { intake: eaten.length ? eaten.reduce((a, v) => a + v, 0) / eaten.length : prior, weightKg: trendWeights(days).at(-1) ?? 80 }
}

/** Fills the dates between first and last so the estimate can walk day by day. */
export function consecutiveDays(from: string, to: string, by: Map<string, { intake?: number; weightKg?: number }>): ExpDay[] {
  const out: ExpDay[] = []
  for (let d = dayIndex(from); d <= dayIndex(to); d++) {
    const date = new Date(d * DAY).toISOString().slice(0, 10)
    out.push({ date, ...by.get(date) })
  }
  return out
}

export interface CheckInInput {
  tdee: number
  trendKg: number
  /** wanted change in kg per week (negative to lose) */
  kgPerWeek: number
  current: { energy?: number; protein?: number; fat?: number; carbohydrate?: number }
  /** kcal floor: never propose less than this */
  floor: number
  /** protein and fat set per kg of body weight: the grams follow the trend weight */
  perKg?: { protein?: number; fat?: number } | null
}

export interface Proposal {
  energy: number
  protein: number
  fat: number
  carbohydrate: number
  /** the target the maths asks for before smoothing */
  raw: number
  /** true when the change is too small to bother (within 50 kcal) */
  steady: boolean
}

const round = (v: number, step: number) => Math.round(v / step) * step

/**
 * The new daily targets: expenditure plus the energy for the weekly pace, moved halfway from the
 * current target (big jumps arrive over two or three check-ins), never below the floor. Protein
 * stays where the person put it, fat keeps its grams unless it no longer fits, carbs take the rest.
 */
export function proposeTargets(c: CheckInInput): Proposal {
  const raw = Math.max(c.floor, c.tdee + (c.kgPerWeek * KCAL_PER_KG) / 7)
  const cur = c.current.energy
  const next = cur ? cur + 0.5 * (raw - cur) : raw
  const steady = !!cur && Math.abs(raw - cur) < 50
  const energy = steady ? cur! : round(Math.max(c.floor, next), 10)
  let protein = c.perKg?.protein ? round(c.perKg.protein * c.trendKg, 5) : (c.current.protein ?? round(1.8 * c.trendKg, 5))
  let fat = c.perKg?.fat ? round(c.perKg.fat * c.trendKg, 5) : round(Math.min(c.current.fat ?? (energy * 0.25) / 9, (energy * 0.35) / 9), 5)
  // per-kg settings on a small energy target: fat gives way first, then protein, so the three still fit
  if (protein * 4 + fat * 9 > energy) fat = Math.max(0, Math.floor((energy - protein * 4) / 9 / 5) * 5)
  if (protein * 4 + fat * 9 > energy) protein = Math.floor(energy / 4 / 5) * 5
  const carbohydrate = round(Math.max(0, (energy - protein * 4 - fat * 9) / 4), 5)
  return { energy, protein, fat, carbohydrate, raw: Math.round(raw), steady }
}
