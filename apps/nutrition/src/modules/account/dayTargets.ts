// Server side of training-day targets: one resolver per request that knows which days are training
// days (weekdays, or the gym's finished workouts and plan) and adjusts that day's targets.
import type { Db } from '@/db'
import type { MacroTargets } from '@/db/schema'
import { adjustForDay, isTrainingDay, trainingPerWeek } from '@/lib/dayTargets'
import { training } from '@/modules/training/source'
import { clientToday } from '@/server/today'
import type { User } from '@/server/session'

const DAY = 86_400_000
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(iso + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10)

export type DayResolver = (
  t: MacroTargets | null,
  date: string
) => { targets: MacroTargets | null; delta: number; training: boolean | null }

/** `today` is the person's (the client's date, server/today.ts): the plan starts there. */
export async function dayTargetsResolver(db: Db, user: User, today?: string): Promise<DayResolver> {
  const conf = user.settings.dayTargets
  if (!conf?.enabled) return t => ({ targets: t, delta: 0, training: null })
  let og: { done: Set<string>; plan: Record<string, string> } | null = null
  if (conf.source === 'gym' || conf.source === 'opengym') {
    // the days only: a year back, and the plan for the next two weeks. From the person's today:
    // from the server's (UTC), a Halifax evening's plan started tomorrow and the day lost its
    // training-day targets until the workout was logged (#92).
    const day = clientToday(today)
    const tr = await training(db, user.id, addDays(day, -400), addDays(day, 14), { entries: false, today: day })
    if (tr.linked) og = { done: new Set(tr.workouts.map(w => w.d)), plan: tr.plan }
  }
  const perWeek = trainingPerWeek(conf, og, user.settings.profile?.trainingDays ?? 3)
  return (t, date) => {
    const training = isTrainingDay(conf, date, og)
    return { ...adjustForDay(t, conf, training, perWeek, date), training }
  }
}
