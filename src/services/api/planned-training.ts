/* The coming training days for food's targets on them (packages/food/modules/training/source.ts), by the
 * same rules as the app's (core/training-days.ts), from the profile in the records. */
import { today as todayIn } from '@forklift/core/time'
import { trainingPlan, type TrainingPlan } from '@forklift/core/training-days'
import type { Profile } from './profile.ts'
import { readable, zoneOf } from './reminders.ts'

/** `from` is the day food asks about; today is the day where the person is. Null for a profile that cannot be read. */
export function plannedTraining(S: Profile, from: string): TrainingPlan | null {
  const zone = zoneOf(S)
  try {
    return trainingPlan(readable(S), zone ? todayIn(zone) : from, from)
  } catch (e) {
    console.error('food: the plan of the training days', e instanceof Error ? e.message : e)
    return null
  }
}
