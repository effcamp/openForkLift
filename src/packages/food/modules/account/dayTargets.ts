// Server side of training-day targets: one resolver per request that knows which days are training
// days (weekdays, or the gym's finished workouts and plan) and adjusts that day's targets.
import { eq } from 'drizzle-orm'
import type { Db } from '@/db'
import { users, type MacroTargets } from '@/db/schema'
import { adjustForDay, isTrainingDay, loopWeekOn, noteLoopWeek, trainingPerWeek, type GymDays, type LoopWeeks } from '@/lib/dayTargets'
import { training, trainingPlan } from '@/modules/training/source'
import { clientToday } from '@/server/today'
import type { User } from '@/server/user'
import { addDays } from '@forklift/core/time'

export type DayResolver = (t: MacroTargets | null, date: string) => { targets: MacroTargets | null; delta: number; training: boolean | null }

/** Notes which rule holds from today on, when that is another than before. Read again under a lock, as in updateMe. */
async function noteLoop(db: Db, user: User, today: string, loop: number | null, weekdays: number): Promise<LoopWeeks> {
  const known = user.settings.loopWeeks ?? []
  if (noteLoopWeek(known, today, loop, weekdays) === known) return known
  return db.transaction(async (tx) => {
    const [now] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, user.id)).for('update')
    const settings = now?.settings ?? user.settings
    const before = settings.loopWeeks ?? []
    const loopWeeks = noteLoopWeek(before, today, loop, weekdays)
    if (loopWeeks !== before) await tx.update(users).set({ settings: { ...settings, loopWeeks } }).where(eq(users.id, user.id))
    return loopWeeks
  })
}

/** `today` is the person's (the client's date, server/today.ts): the plan starts there. */
export async function dayTargetsResolver(db: Db, user: User, today?: string): Promise<DayResolver> {
  const conf = user.settings.dayTargets
  if (!conf?.enabled) return (t) => ({ targets: t, delta: 0, training: null })
  let og: GymDays | null = null
  if (conf.source === 'gym' || conf.source === 'opengym') {
    // the days only: a year back, and the plan for the next two weeks. From the person's today:
    // from the server's (UTC), a Halifax evening's plan started tomorrow and the day lost its
    // training-day targets until the workout was logged (#92).
    const day = clientToday(today)
    const tr = await training(db, user.id, addDays(day, -400), addDays(day, 14), { entries: false })
    if (tr.linked) og = { done: new Set(tr.workouts.map((w) => w.d)), plan: await trainingPlan(day) }
  }
  const fallback = user.settings.profile?.trainingDays ?? 3
  const byWeekdays = trainingPerWeek(conf, og, fallback)
  // While a loop runs its open days say nothing about how often somebody trains: the workouts a week that are set do.
  const plan = og?.plan
  const now = plan?.loop ? (plan.loop.perWeek ?? fallback) : null
  const notes = plan ? await noteLoop(db, user, plan.today, now, byWeekdays) : []
  const perWeek = (date: string) => (plan && date >= plan.today ? now : loopWeekOn(notes, date)?.perWeek) ?? byWeekdays
  return (t, date) => {
    const training = isTrainingDay(conf, date, og, notes)
    return { ...adjustForDay(t, conf, training, perWeek(date), date), training }
  }
}
