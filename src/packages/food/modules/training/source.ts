// Where nutrition reads training from: which days were training days, which of the coming ones are, and
// each session's best lifts (training-day targets, "strength on this diet" in the check-in). They are the
// gym's records, which the gym API plugs in with useTrainingSource.
import type { TrainingPlan } from '@forklift/core/training-days'
import type { Db } from '@/db'
import { workoutSummaries, type GymTrainingState, type WorkoutSummary } from './summary'

export interface TrainingSource {
  /** The gym's state with the finished workouts from `from` to `to`; without `entries` only their days and times. */
  state(db: Db, userId: string, from: string, to: string, opts: { entries: boolean }): Promise<GymTrainingState>
  /** The coming training days, by the gym's own rules (core/training-days.ts), from `from` on; null when they cannot be read. */
  plan(from: string): Promise<TrainingPlan | null>
}

export interface Training {
  /** false when nothing says how this person trains */
  linked: boolean
  workouts: WorkoutSummary[]
}

let current: TrainingSource | null = null

/** The gym's records; null for none (the tests). */
export function useTrainingSource(source: TrainingSource | null) {
  current = source
}

/** The coming training days; null when nothing says how this person trains. */
export const trainingPlan = async (from: string): Promise<TrainingPlan | null> => (current ? current.plan(from) : null)

/**
 * Finished workouts from `from` to `to` as day summaries. `entries: false` is enough to know the days
 * (training-day targets) and spares reading every set.
 */
export async function training(db: Db, userId: string, from: string, to: string, { entries = true }: { entries?: boolean } = {}): Promise<Training> {
  if (!current) return { linked: false, workouts: [] }
  // the 400-day cutoff of workoutSummaries counts back from `to`
  const state = await current.state(db, userId, from, to, { entries })
  return { linked: true, workouts: workoutSummaries(state, to).filter((w) => w.d >= from && w.d <= to) }
}
