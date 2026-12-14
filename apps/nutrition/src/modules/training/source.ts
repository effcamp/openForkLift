// Where nutrition reads training from: which days were training days, the plan, and each session's
// best lifts (training-day targets, "strength on this diet" in the check-in). On its own, the copy
// the openGym link keeps; served by the one API (docs/WAVE3.md, step 3, area 6), the gym's records,
// which the host plugs in with useTrainingSource. The gym's state is read in the shape of its
// profile document, so remoteWorkouts and remotePlan turn it into day summaries as before.
import type { Db } from '@/db'
import type { OpenGymWorkout } from '@/db/schema'
import { remotePlan, remoteWorkouts, training as linkTraining } from '../integration/opengym'

export interface GymTrainingState {
  unit?: string
  workouts?: unknown[]
  customEx?: unknown[]
  routines?: unknown[]
  week?: Record<string, unknown>
  dayPlan?: Record<string, unknown>
}

export interface TrainingSource {
  /** The gym's state with the finished workouts from `from` to `to`; without `entries` only their days and times. */
  state(db: Db, userId: string, from: string, to: string, opts: { entries: boolean }): Promise<GymTrainingState>
}

export interface Training {
  /** false when nothing says how this person trains */
  linked: boolean
  workouts: OpenGymWorkout[]
  /** the next two weeks from today: a routine's name, or 'rest' */
  plan: Record<string, string>
}

let current: TrainingSource | null = null

/** The one API's gym records; null goes back to the openGym link. */
export function useTrainingSource(source: TrainingSource | null) {
  current = source
}

/** Whether training comes from the gym's own records (then there is no link to make). */
export const fromGym = () => current !== null

/**
 * Finished workouts from `from` to `to` as day summaries, and the plan from `today`. `entries: false`
 * is enough to know the days (training-day targets) and spares reading every set.
 */
export async function training(
  db: Db,
  userId: string,
  from: string,
  to: string,
  { entries = true, today = new Date().toISOString().slice(0, 10) }: { entries?: boolean; today?: string } = {}
): Promise<Training> {
  if (!current) return linkTraining(db, userId, from, to)
  // the 400-day cutoff of remoteWorkouts counts back from `to`
  const state = await current.state(db, userId, from, to, { entries })
  const data = { state: state as Parameters<typeof remoteWorkouts>[0]['state'] }
  return {
    linked: true,
    workouts: remoteWorkouts(data, to).filter(w => w.d >= from && w.d <= to),
    plan: remotePlan(data, today)
  }
}
