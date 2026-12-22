// Which doses of a supplement a day has, and which of them are taken: for the stack's list (service.ts)
// and the rings (../analytics/service.ts).
import type { SupplementSchedule } from '@/db/schema'
import { dayOf, weekdayOf } from '@forklift/core/time'

interface Stacked {
  schedule: SupplementSchedule | null
  active: boolean
  addedOn: string | null
  createdAt: Date
}
interface Taken {
  id: string
  scheduledTime: string | null
}

/**
 * The day it was added. One added by an app that did not say (before 2026-12-22) has only the instant:
 * the earliest day that was anywhere, so that none of its doses is hidden on the day itself.
 */
export const addedOn = (s: Pick<Stacked, 'addedOn' | 'createdAt'>): string => s.addedOn ?? dayOf(s.createdAt.getTime(), 'Etc/GMT+12')

/** Whether its schedule has doses on this day: not paused, one of its weekdays, and it was there already. */
export function dueOn(s: Stacked, date: string): boolean {
  const { schedule } = s
  if (!schedule || !s.active || date < addedOn(s)) return false
  return schedule.days.length === 0 || schedule.days.includes(weekdayOf(date))
}

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))

/**
 * Which intake each time of the schedule was taken with. One taken for a time the schedule no longer
 * has (the dose was moved after it was taken) stands for the open dose nearest to it.
 */
export function takenAt(times: string[], intakes: Taken[]): Map<string, Taken> {
  const out = new Map<string, Taken>()
  const moved: { time: string; intake: Taken }[] = []
  for (const intake of intakes) {
    const time = intake.scheduledTime
    if (!time) continue
    if (times.includes(time) && !out.has(time)) out.set(time, intake)
    else moved.push({ time, intake })
  }
  for (const { time, intake } of moved.sort((a, b) => a.time.localeCompare(b.time))) {
    const away = (t: string) => Math.abs(minutes(t) - minutes(time))
    const [nearest] = times.filter((t) => !out.has(t)).sort((a, b) => away(a) - away(b))
    if (nearest) out.set(nearest, intake)
  }
  return out
}

/** The times a new schedule took away: not those moved, which have a new time in their place (the nearest). */
export function timesTakenAway(before: string[], after: string[]): string[] {
  let gone = before.filter((t) => !after.includes(t))
  for (const time of after.filter((t) => !before.includes(t))) {
    const away = (t: string) => Math.abs(minutes(t) - minutes(time))
    const [from] = [...gone].sort((a, b) => away(a) - away(b))
    gone = gone.filter((t) => t !== from)
  }
  return gone
}

/** The doses of a day. Before the supplement was added, only those taken for that day afterwards. */
export function dosesOn(s: Stacked, date: string, intakes: Taken[]) {
  const { schedule } = s
  if (!schedule || !s.active) return []
  const due = dueOn(s, date)
  if (!due && date >= addedOn(s)) return []
  const taken = takenAt(schedule.times, intakes)
  return schedule.times.flatMap((time) => {
    const intake = taken.get(time)
    if (!due && !intake) return []
    return [{ time, servings: schedule.servings, taken: !!intake, ...(intake ? { intakeId: intake.id } : {}) }]
  })
}
