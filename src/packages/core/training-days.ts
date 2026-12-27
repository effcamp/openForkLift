// Which of the coming days are training days, for food's targets on them (#611). The server asks this of the profile in
// its records, so that food has no reading of the plan of its own.
//
// With fixed weekdays the plan says it: a day set by hand, else its weekday. A coach's week counts the same, since its
// sessions have no day of their own. Your own loop has no weekdays (coming-days.ts): a day counts when it is set, by hand
// or as the weekday of a routine that is not in the loop. An open day is a rest day until something is trained on it,
// today as well, whatever comes next in the loop.
import { comingDay } from './coming-days.ts'
import { effectiveRoutineIds } from './history.ts'
import { runningLoopIds } from './queue.ts'
import { addDays, weekdayOf } from './time.ts'
import { weekTargetOf } from './week-left.ts'
import type { State } from './model.ts'

/** How far ahead the plan is asked. */
const DAYS = 14

export interface TrainingPlan {
  /** The person's day. */
  today: string
  /** Two weeks by the weekdays and the days set by hand: true trains, false is a rest day somebody set. A day that
      nothing is said of is left out. While a loop runs it is the weekdays alone, for the days from before it: a day set
      by hand is the loop's then. */
  week: Record<string, boolean>
  /** While your own loop runs: the days from `today` on that are set to train, and the workouts a week that are set. */
  loop: { days: string[]; perWeek: number | null } | null
}

function byWeekday(S: State, iso: string): boolean | undefined {
  if (effectiveRoutineIds({ ...S, queue: null }, iso, iso).length) return true
  const set = S.dayPlan?.[iso] ?? S.week?.[weekdayOf(iso)] ?? []
  return ([] as string[]).concat(set).includes('rest') ? false : undefined
}

/** `from` is the first day of `week`: food asks about a day beside today too. */
export function trainingPlan(S: State, today: string, from: string = today): TrainingPlan {
  const looping = runningLoopIds(S).size > 0
  const weekly = looping ? { ...S, dayPlan: {} } : S
  const ahead = (day: string) => Array.from({ length: DAYS }, (_, i) => addDays(day, i))
  const week = ahead(from).flatMap(iso => {
    const trains = byWeekday(weekly, iso)
    return trains === undefined ? [] : [[iso, trains] as const]
  })
  return {
    today,
    week: Object.fromEntries(week),
    loop: looping
      ? { days: ahead(today).filter(iso => comingDay(S, iso, today).kind === 'planned'), perWeek: weekTargetOf(S) }
      : null
  }
}
