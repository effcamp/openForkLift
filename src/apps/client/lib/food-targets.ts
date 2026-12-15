// The rules of the food targets and the weekly check-in screens (root docs/WAVE3.md step 3, area 6),
// ported from nutrition's lib/targets.ts (the first targets), lib/dayTargets.ts (training days and
// your own week), the macro presets and per-kg macros of its targets page, and the pace steps of
// its check-in page. The check-in's own maths (expenditure, the proposal, the soft landing) runs on
// the server; these are what the screens work out while someone types. Pure, with a test beside it.
import type { DayTargetsConf, Everyday, Goal, Pace, Sex } from '@forklift/contract/food/types'

// ------------------------------------------------------------------ first targets --
// Resting energy uses the Mifflin-St Jeor equation (or the value someone had measured), daily
// energy multiplies it by an activity factor (everyday movement plus training days), and the goal
// shifts it by a weekly pace (7700 kcal per kg of body weight). Protein is set per kg of body
// weight, fat at a quarter of the energy, carbohydrate takes the rest. A starting point to edit.

export interface Answers {
  goal: Goal
  pace?: Pace
  sex: Sex
  calcAs?: 'male' | 'female'
  birthYear: number
  heightCm: number
  weightKg: number
  everyday: Everyday
  trainingDays: number
  restingKcal?: number
}

export const PACE_KG_PER_WEEK: Record<'lose' | 'gain', Record<Pace, number>> = {
  lose: { easy: 0.25, normal: 0.5, fast: 0.75 },
  gain: { easy: 0.1, normal: 0.25, fast: 0.4 }
}
const EVERYDAY_FACTOR: Record<Everyday, number> = { sitting: 1.25, mixed: 1.4, active: 1.6 }
const PROTEIN_PER_KG: Record<Goal, number> = { lose: 2.0, maintain: 1.6, gain: 1.8, recomp: 2.0 }

export interface Suggestion {
  bmr: number
  tdee: number
  /** daily energy change for the goal, kcal (negative = deficit) */
  adjustment: number
  /** true when the floor (resting energy, or 1200/1500 kcal) lifted the target */
  floored: boolean
  energy: number
  protein: number
  carbohydrate: number
  fat: number
  fibre: number
  /** ml per day: 35 ml per kg, a little more with many training days, within 1.5 to 4 l */
  water: number
}

const round = (v: number, step: number) => Math.round(v / step) * step

export function suggestTargets(p: Answers, year = new Date().getFullYear()): Suggestion {
  const age = Math.min(100, Math.max(14, year - p.birthYear))
  const sex = p.sex === 'other' && p.calcAs ? p.calcAs : p.sex
  const sexTerm = sex === 'male' ? 5 : sex === 'female' ? -161 : -78
  const bmr =
    p.restingKcal && p.restingKcal > 0 ? p.restingKcal : 10 * p.weightKg + 6.25 * p.heightCm - 5 * age + sexTerm
  const factor = Math.min(2.1, EVERYDAY_FACTOR[p.everyday] + 0.05 * Math.min(7, Math.max(0, p.trainingDays)))
  const tdee = bmr * factor
  let adjustment = 0
  if (p.goal === 'lose' || p.goal === 'gain') {
    const kg = PACE_KG_PER_WEEK[p.goal][p.pace ?? 'normal']
    adjustment = ((p.goal === 'lose' ? -1 : 1) * kg * 7700) / 7
  } else if (p.goal === 'recomp') adjustment = -0.05 * tdee
  const floor = Math.max(bmr, sex === 'male' ? 1500 : 1200)
  const raw = tdee + adjustment
  const energy = round(Math.max(raw, floor), 10)
  const protein = round(PROTEIN_PER_KG[p.goal] * p.weightKg, 5)
  const fat = round(Math.max((energy * 0.25) / 9, 0.6 * p.weightKg), 5)
  const carbohydrate = round(Math.max(0, (energy - protein * 4 - fat * 9) / 4), 5)
  const fibre = round(Math.max(25, (energy / 1000) * 14), 1)
  const water = Math.min(4000, Math.max(1500, round(35 * p.weightKg + Math.max(0, p.trainingDays - 3) * 100, 100)))
  return {
    bmr: Math.round(bmr),
    tdee: Math.round(tdee),
    adjustment: Math.round(adjustment),
    floored: raw < floor,
    energy,
    protein,
    carbohydrate,
    fat,
    fibre,
    water
  }
}

/** Whether the body answers are enough to work with (and not a typo). */
export function bodyOk(
  a: { birthYear: number | null; heightCm: number | null; weightKg: number | null; restingKcal?: number | null },
  year = new Date().getFullYear()
): boolean {
  const { birthYear: b, heightCm: h, weightKg: w, restingKcal: r } = a
  return (
    !!b &&
    b > year - 100 &&
    b < year - 12 &&
    !!h &&
    h > 100 &&
    h < 250 &&
    !!w &&
    w > 30 &&
    w < 300 &&
    (r == null || (r >= 600 && r <= 5000))
  )
}

/**
 * Training days a week from the gym's own log: the days with a finished workout in the last four
 * weeks, divided by four (at most 7). Null when there is none, so the question keeps its default.
 */
export function trainingDaysFromLog(days: string[], today: string): number | null {
  const from = shift(today, -27)
  const n = new Set(days.filter(d => d >= from && d <= today)).size
  return n ? Math.min(7, Math.round(n / 4)) : null
}

// ------------------------------------------------------------------ macros --

/** Protein / carbs / fat as a share of energy, in percent. */
export const MACRO_PRESETS = [
  { id: 'balanced', p: 25, c: 45, f: 30 },
  { id: 'highProtein', p: 35, c: 35, f: 30 },
  { id: 'lowCarb', p: 30, c: 25, f: 45 },
  { id: 'keto', p: 25, c: 5, f: 70 }
] as const

/** Grams for a split in percent of `kcal` (4 / 4 / 9 kcal per g; protein and carbs to 5 g). */
export function splitGrams(
  kcal: number,
  p: number,
  c: number,
  f: number
): { protein: number; carbohydrate: number; fat: number } {
  return {
    protein: round((kcal * p) / 400, 5),
    carbohydrate: round((kcal * c) / 400, 5),
    fat: Math.round((kcal * f) / 900)
  }
}

/** Grams from protein and fat per kg of body weight; carbohydrate takes what is left of the energy. */
export function gramsPerKg(
  pk: { protein: number; fat: number },
  weightKg: number,
  kcal: number | null
): { protein: number; fat: number; carbohydrate?: number } {
  const protein = round(pk.protein * weightKg, 5)
  const fat = round(pk.fat * weightKg, 5)
  return { protein, fat, ...(kcal ? { carbohydrate: round(Math.max(0, (kcal - protein * 4 - fat * 9) / 4), 5) } : {}) }
}

/** Per-kg values to start from: what the grams are now, within what the server takes. */
export function perKgFrom(
  g: { protein: number | null; fat: number | null },
  weightKg: number
): { protein: number; fat: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v * 10) / 10))
  return {
    protein: clamp(g.protein ? g.protein / weightKg : 2, 0.5, 4),
    fat: clamp(g.fat ? g.fat / weightKg : 0.8, 0.3, 2.5)
  }
}

/** The share of the energy a macro brings, in percent; null without both numbers. */
export function shareOf(kcal: number | null, grams: number | null, kcalPerG: number): number | null {
  return kcal && grams ? Math.round(((grams * kcalPerG) / kcal) * 100) : null
}

/**
 * Whether protein, carbs and fat add up to the energy: `off` kcal over (+) or under (-), and `fits`
 * within 8 %. Null until all four are there.
 */
export function macroFit(
  kcal: number | null,
  protein: number | null,
  carbohydrate: number | null,
  fat: number | null
): { sum: number; off: number; fits: boolean } | null {
  if (!kcal || !protein || !carbohydrate || !fat) return null
  const sum = protein * 4 + carbohydrate * 4 + fat * 9
  const off = Math.round(sum - kcal)
  return { sum: Math.round(sum), off, fits: Math.abs(off) <= kcal * 0.08 }
}

// ------------------------------------------------------------------ training days and your own week --

export const DEFAULT_DAY_TARGETS: DayTargetsConf = {
  enabled: false,
  source: 'gym',
  weekdays: [1, 3, 5],
  extraKcal: 200
}

/** What a custom week adds up to against seven base days (0 = the week total is kept). */
export const weekBalance = (perDay: number[] | undefined): number => (perDay ?? []).reduce((a, v) => a + (v || 0), 0)

/**
 * Bring a custom week back to its total: the difference is taken from (or given to) the days that
 * are not above the base, in steps of 10 kcal; the high days stay as the person set them.
 */
export function balanceWeek(perDay: number[]): number[] {
  const out = Array.from({ length: 7 }, (_, i) => Math.round(perDay[i] || 0))
  const off = weekBalance(out)
  if (off === 0) return out
  let idx = out.map((v, i) => ((off > 0 ? v <= 0 : v >= 0) ? i : -1)).filter(i => i >= 0)
  if (!idx.length) idx = [0, 1, 2, 3, 4, 5, 6]
  const each = Math.trunc(off / idx.length / 10) * 10
  for (const i of idx) out[i]! -= each
  out[idx[idx.length - 1]!]! -= off - each * idx.length
  return out
}

/** How much less a rest day gets so the week adds up: extra × training days / rest days. */
export function restDayLess(extraKcal: number, perWeek: number): number {
  return perWeek > 0 && perWeek < 7 ? Math.round((extraKcal * perWeek) / (7 - perWeek)) : 0
}

// ------------------------------------------------------------------ the check-in's pace --

/** The paces offered, kg a week (or % of body weight a week): negative loses. */
export const PACES = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5]

export const nearestPace = (v: number): number => PACES.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a))

/**
 * The pace a setting means now: 0 once the goal is reached, else the % pace, the kg pace set, or
 * (nothing set) the full pace the server works with before the soft landing.
 */
export function paceNow(
  s: { reached: boolean; kgPerWeek: number; fullKgPerWeek?: number },
  set: { kgPerWeek?: number; pctPerWeek?: number } | undefined
): number {
  if (s.reached) return 0
  if (set?.pctPerWeek !== undefined) return set.pctPerWeek
  return set?.kgPerWeek ?? s.fullKgPerWeek ?? s.kgPerWeek
}

/** Switching between kg and % a week keeps about the same pace. */
export function switchPaceUnit(
  to: 'kg' | 'pct',
  kgPerWeek: number,
  bodyKg: number | null
): { kgPerWeek?: number; pctPerWeek?: number } {
  return to === 'pct'
    ? { pctPerWeek: bodyKg ? nearestPace((kgPerWeek / bodyKg) * 100) : -0.5, kgPerWeek: undefined }
    : { kgPerWeek: nearestPace(kgPerWeek), pctPerWeek: undefined }
}

/** When lifts slip on a cut: one step slower, never below a quarter a week. Null otherwise. */
export function slowerPace(verdict: 'slipping' | 'holding' | 'climbing' | null, pace: number): number | null {
  return verdict === 'slipping' && pace < -0.25 ? Math.min(-0.25, Math.round((pace + 0.25) * 100) / 100) : null
}

export const confidenceLevel = (c: number): 'high' | 'mid' | 'low' => (c >= 0.75 ? 'high' : c >= 0.4 ? 'mid' : 'low')

/** The day a check-in is due again, a week after the last one. */
export const nextCheckIn = (last: string): string => shift(last, 7)

function shift(iso: string, n: number): string {
  const d = new Date(iso + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
