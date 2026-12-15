// Where nutrition reads training from: which days were training days, the plan, and each session's
// best lifts (training-day targets, "strength on this diet" in the check-in). They are the gym's
// records, which the gym API plugs in with useTrainingSource (docs/WAVE3.md, step 3, area 6).
import type { Db } from '@/db'
import { plannedDays, workoutSummaries, type GymTrainingState, type WorkoutSummary } from './summary'

export interface TrainingSource {
  /** The gym's state with the finished workouts from `from` to `to`; without `entries` only their days and times. */
  state(db: Db, userId: string, from: string, to: string, opts: { entries: boolean }): Promise<GymTrainingState>
}

export interface Training {
  /** false when nothing says how this person trains */
  linked: boolean
  workouts: WorkoutSummary[]
  /** the next two weeks from today: a routine's name, or 'rest' */
  plan: Record<string, string>
}

let current: TrainingSource | null = null

/** The gym's records; null for none (the tests). */
export function useTrainingSource(source: TrainingSource | null) {
  current = source
}

/**
 * Finished workouts from `from` to `to` as day summaries, and the plan from `today`. `entries: false`
 * is enough to know the days (training-day targets) and spares reading every set.
 */
export async function training(db: Db, userId: string, from: string, to: string, { entries = true, today = new Date().toISOString().slice(0, 10) }: { entries?: boolean; today?: string } = {}): Promise<Training> {
  if (!current) return { linked: false, workouts: [], plan: {} }
  // the 400-day cutoff of workoutSummaries counts back from `to`
  const state = await current.state(db, userId, from, to, { entries })
  return { linked: true, workouts: workoutSummaries(state, to).filter((w) => w.d >= from && w.d <= to), plan: plannedDays(state, today) }
}
