// The diary a day at a time, for what asks whether days were logged in full: the check-in's estimate
// and the question about a meal with nothing in it.
import { and, eq, gte, lte, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { answerGapInput } from '@forklift/contract/food/schemas'
import type { MealGap } from '@forklift/contract/food/types'
import type { Db } from '@/db'
import { diaryEntries, mealGaps } from '@/db/schema'
import { dayGaps, expectedMeals, type DayGaps, type DiaryDayFacts } from '@/lib/full-days'
import type { User } from '@/server/user'
import { targetHistory, targetsOn } from '../account/service'
import { DRINKS_SLOT } from './service'

export interface LoggedDay extends DiaryDayFacts, DayGaps {
  date: string
  /** the part of `kcal` that was guessed */
  guessed: number
}

const DAY = 86_400_000
const LOOK_BACK = 28 // what expectedMeals reads before a day

/** The days from `from` to `to` with something logged, oldest first, each with what is missing in it. */
export async function loggedDays(db: Db, user: User, from: string, to: string, targets?: Awaited<ReturnType<typeof targetHistory>>): Promise<LoggedDay[]> {
  const start = new Date(Date.parse(from + 'T12:00:00Z') - LOOK_BACK * DAY).toISOString().slice(0, 10)
  const kcal = sql`(${diaryEntries.nutrients}->>'energy')::float`
  const rows = await db
    .select({
      date: diaryEntries.date,
      meal: diaryEntries.mealSlot,
      kcal: sql<number>`coalesce(sum(${kcal}), 0)`,
      guessed: sql<number>`coalesce(sum(${kcal}) filter (where ${diaryEntries.estimated}), 0)`,
      unknown: sql<number>`count(*) filter (where not (${diaryEntries.nutrients} ? 'energy'))::int`,
    })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, user.id), gte(diaryEntries.date, start), lte(diaryEntries.date, to)))
    .groupBy(diaryEntries.date, diaryEntries.mealSlot)
  const days = new Map<string, { kcal: number; guessed: number; unknown: number; meals: Set<string> }>()
  for (const r of rows) {
    const d = days.get(r.date) ?? { kcal: 0, guessed: 0, unknown: 0, meals: new Set<string>() }
    d.kcal += r.kcal
    d.guessed += r.guessed
    d.unknown += r.unknown
    // a coffee is in the day's kcal, but it is no meal
    if (r.meal !== DRINKS_SLOT) d.meals.add(r.meal)
    days.set(r.date, d)
  }
  const answers = new Map<string, Map<string, 'skipped' | 'unknown'>>()
  for (const g of await db.select().from(mealGaps).where(and(eq(mealGaps.userId, user.id), gte(mealGaps.date, from), lte(mealGaps.date, to)))) {
    const of = answers.get(g.date) ?? new Map<string, 'skipped' | 'unknown'>()
    answers.set(g.date, of.set(g.mealSlot, g.answer))
  }
  const goals = targets ?? (await targetHistory(db, user.id))
  return [...days]
    .filter(([date]) => date >= from)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, d]) => ({ date, ...d, ...dayGaps(date, d, expectedMeals(date, days, user.settings.mealSlots), answers.get(date), targetsOn(goals, date)?.energy) }))
}

/** The meals to ask about, newest day first. A day with nothing at all is not asked about: nobody knows what was eaten. */
export async function mealGapsIn(db: Db, user: User, from: string, to: string): Promise<MealGap[]> {
  const days = await loggedDays(db, user, from, to)
  const name = new Map(user.settings.mealSlots.map((s) => [s.id, s.name]))
  return days.reverse().flatMap((d) => (d.meals.size ? d.open.map((mealSlot) => ({ date: d.date, mealSlot, name: name.get(mealSlot) ?? mealSlot })) : []))
}

export async function answerGap(db: Db, userId: string, { date, mealSlot, answer }: z.infer<typeof answerGapInput>): Promise<void> {
  if (answer === null) await db.delete(mealGaps).where(and(eq(mealGaps.userId, userId), eq(mealGaps.date, date), eq(mealGaps.mealSlot, mealSlot)))
  else
    await db
      .insert(mealGaps)
      .values({ userId, date, mealSlot, answer })
      .onConflictDoUpdate({ target: [mealGaps.userId, mealGaps.date, mealGaps.mealSlot], set: { answer } })
}
