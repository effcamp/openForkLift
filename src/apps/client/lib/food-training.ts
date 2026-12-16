// What the day's training means for eating (FEATURES.md §11, ported from nutrition's
// lib/training.ts and its Today page): protein meals, the session's rough cost, and when this
// person usually lifts, for a snack before it. Read from the gym's own profile on this device (its
// workouts and plan are the records the server keeps), so nothing goes over a link between apps.
// Pure, with a test beside it. Nothing here changes a target.
import { isProteinMeal } from '@forklift/core/food-prefs'

/** A logged workout, as much of it as these rules read (types/model.ts Workout). */
export interface WorkoutTimes {
  id?: string
  d: string
  name?: string
  start?: number
  end?: number
  prs?: unknown
}

/**
 * Protein feedings: a meal counts when it brings at least 0.4 g per kg of body weight (Schoenfeld &
 * Aragon 2018), at least 20 g. Without a weight, a quarter of the day's protein target stands in,
 * else 25 g. Four is the goal (fewer with fewer protein meals in the day); a nudge, not a ceiling.
 */
export function proteinFeedings(
  mealProtein: number[],
  weightKg: number | null,
  proteinTarget?: number | null,
  slots = 4
): { per: number; count: number; goal: number } {
  const per = weightKg
    ? Math.max(20, Math.round(weightKg * 0.4))
    : proteinTarget
      ? Math.max(20, Math.round(proteinTarget / 4))
      : 25
  return { per, count: mealProtein.filter(g => g >= per).length, goal: Math.max(1, Math.min(4, slots)) }
}

/**
 * Rough energy of a lifting session: MET 5 (between the Compendium's moderate 3.5 and vigorous 6.0
 * resistance training) × body weight × hours, to the nearest 10 kcal, at most three hours counted.
 * Shown as context, never added to the day's target: the weekly check-in already measures what
 * you burn, training included.
 */
export function sessionKcal(minutes: number | null, weightKg: number | null): number | null {
  if (!minutes || minutes < 10 || !weightKg) return null
  return Math.round((5 * weightKg * Math.min(minutes, 180)) / 60 / 10) * 10
}

/** A finished session's length in whole minutes; null without both clock times or past ten hours. */
export function workoutMinutes(w: Pick<WorkoutTimes, 'start' | 'end'>): number | null {
  if (typeof w.start !== 'number' || typeof w.end !== 'number' || !(w.end > w.start)) return null
  const m = Math.round((w.end - w.start) / 60_000)
  return m > 0 && m < 600 ? m : null
}

/** Minutes after local midnight of a moment. */
export const minutesOfDay = (ms: number): number => {
  const d = new Date(ms)
  return d.getHours() * 60 + d.getMinutes()
}

/**
 * When this person usually starts training, in minutes after local midnight: the median start of
 * the timed sessions, to the quarter hour. Null with fewer than three, or when the middle half
 * spreads over three hours (no habit to plan a snack around).
 */
export function usualStartMinutes(workouts: Pick<WorkoutTimes, 'start' | 'end'>[]): number | null {
  const mins = workouts
    .filter(w => typeof w.start === 'number' && workoutMinutes(w) != null)
    .map(w => minutesOfDay(w.start!))
    .sort((a, b) => a - b)
  if (mins.length < 3) return null
  const q = (p: number) => mins[Math.floor(p * (mins.length - 1))]!
  if (q(0.75) - q(0.25) > 180) return null
  return Math.round(q(0.5) / 15) * 15
}

const DAY_MS = 86_400_000
const shift = (iso: string, n: number) =>
  new Date(Date.parse(iso + 'T12:00:00Z') + n * DAY_MS).toISOString().slice(0, 10)

export interface DoneSession {
  id: string | null
  name: string | null
  minutes: number | null
  kcal: number | null
  prs: number
}

export interface TrainingDay {
  /** the sessions logged that day, in the order they started */
  done: DoneSession[]
  /** the routine names planned that day and not logged yet; empty when none */
  planned: string[]
  /** a day the plan leaves free (only said when there is a plan at all) */
  rest: boolean
  /** today only: when this person usually starts, in minutes after midnight */
  usual: number | null
  /** today only, a session still to come at a usual time: a hint to eat carbs before it */
  fuel: boolean
}

/**
 * What the gym says about a day, for the food screens: the sessions done (with their rough cost),
 * or the one planned, or a rest day. The usual start comes from the four weeks before the day, and
 * only today gets it: "usually around 17:00" means nothing for next Thursday.
 */
export function trainingDay({
  workouts,
  date,
  today,
  planned,
  hasPlan,
  weightKg
}: {
  workouts: WorkoutTimes[]
  date: string
  today: string
  /** the routine names the plan has for `date` (core/history.ts effectiveRoutines) */
  planned: string[]
  /** whether the person plans their week at all; without a plan a free day is not called a rest day */
  hasPlan: boolean
  weightKg: number | null
}): TrainingDay {
  const done = workouts
    .filter(w => w.d === date)
    .sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
    .map(w => {
      const minutes = workoutMinutes(w)
      return {
        id: w.id ?? null,
        name: typeof w.name === 'string' && w.name.trim() ? w.name.trim() : null,
        minutes,
        kcal: sessionKcal(minutes, weightKg),
        prs: Array.isArray(w.prs) ? w.prs.length : 0
      }
    })
  const todo = done.length ? [] : planned
  const from = shift(date, -28)
  const usual = date === today ? usualStartMinutes(workouts.filter(w => w.d >= from && w.d < date)) : null
  return {
    done,
    planned: todo,
    rest: !done.length && !todo.length && hasPlan,
    usual,
    fuel: usual != null && todo.length > 0
  }
}

/**
 * A diary day's protein meals, or null when there is nothing to count yet (no meal logged) or
 * nothing to count against (no body weight and no protein target, or no meal that counts). The goal
 * is how many of the day's meals count as protein meals (Settings, Food), at most four. Another meal
 * with enough protein, a big snack say, fills a dot too but never raises the goal.
 */
export function proteinMealsOf(
  meals: {
    name: string
    proteinMeal?: boolean
    entries: unknown[]
    subtotal: { totals: Partial<Record<string, number>> }
  }[],
  weightKg: number | null,
  proteinTarget?: number | null
): { per: number; count: number; goal: number } | null {
  const slots = meals.filter(isProteinMeal).length
  if (!slots || !meals.some(m => m.entries.length) || (!weightKg && !proteinTarget)) return null
  const f = proteinFeedings(
    meals.map(m => m.subtotal.totals.protein ?? 0),
    weightKg,
    proteinTarget,
    slots
  )
  return { ...f, count: Math.min(f.count, f.goal) }
}
