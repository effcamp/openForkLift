// Server side of training-day targets: one resolver per request that knows which days are training
// days (weekdays, or openGym's done workouts and plan) and adjusts that day's targets.
import { eq } from 'drizzle-orm'
import type { Db } from '@/db'
import { opengymLinks, type MacroTargets } from '@/db/schema'
import { adjustForDay, isTrainingDay, trainingPerWeek } from '@/lib/dayTargets'
import type { User } from '@/server/session'

export type DayResolver = (t: MacroTargets | null, date: string) => { targets: MacroTargets | null; delta: number; training: boolean | null }

export async function dayTargetsResolver(db: Db, user: User): Promise<DayResolver> {
  const conf = user.settings.dayTargets
  if (!conf?.enabled) return (t) => ({ targets: t, delta: 0, training: null })
  let og: { done: Set<string>; plan: Record<string, string> } | null = null
  if (conf.source === 'opengym') {
    const [link] = await db.select({ workouts: opengymLinks.workouts, plan: opengymLinks.plan }).from(opengymLinks).where(eq(opengymLinks.userId, user.id))
    if (link) og = { done: new Set(link.workouts.map((w) => w.d)), plan: link.plan }
  }
  const perWeek = trainingPerWeek(conf, og, user.settings.profile?.trainingDays ?? 3)
  return (t, date) => {
    const training = isTrainingDay(conf, date, og)
    return { ...adjustForDay(t, conf, training, perWeek, date), training }
  }
}
