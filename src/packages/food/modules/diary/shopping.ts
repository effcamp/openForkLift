import { and, eq, gte, inArray, lte } from 'drizzle-orm'
import type { Db } from '@/db'
import { diaryEntries, savedMeals, type SavedMealItem } from '@/db/schema'
import type { User } from '@/server/user'
import type { ShoppingItem } from '@forklift/contract/food/types'
import { eachDay, weekdayOf } from '@forklift/core/time'
import { DRINKS_SLOT } from '@forklift/core/water'
import { computeEntry } from './service'

type Line = Omit<ShoppingItem, 'times'>

/**
 * A shopping list from planned days: every food of the range added up by weight or volume, what is
 * logged there and what the meal plan still puts there. Entries without a weight (a "1 portion" quick
 * entry) are listed with how often they appear.
 */
export async function shoppingList(db: Db, user: User, from: string, to: string): Promise<ShoppingItem[]> {
  const logged = await db
    .select({
      date: diaryEntries.date,
      mealSlot: diaryEntries.mealSlot,
      savedMealId: diaryEntries.savedMealId,
      name: diaryEntries.name,
      foodId: diaryEntries.foodId,
      unit: diaryEntries.equivalentUnit,
      quantity: diaryEntries.equivalentQuantity,
    })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, user.id), gte(diaryEntries.date, from), lte(diaryEntries.date, to)))
  const lines: Line[] = [...logged.filter((e) => e.mealSlot !== DRINKS_SLOT), ...(await stillPlanned(db, user, from, to, logged))]
  const out = new Map<string, ShoppingItem>()
  for (const { name, foodId, unit, quantity } of lines) {
    if (!name) continue
    const key = JSON.stringify([name, foodId, unit])
    const line = out.get(key) ?? { name, foodId, unit, quantity: null, times: 0 }
    out.set(key, { ...line, quantity: quantity === null ? line.quantity : (line.quantity ?? 0) + quantity, times: line.times + 1 })
  }
  return [...out.values()]
    .map((i) => ({ ...i, quantity: i.quantity === null ? null : Math.round(i.quantity) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * The foods of the saved meals the meal plan puts on these days and the diary shows as waiting (the
 * app's lib/food-plan.ts): not skipped that day, not logged in that meal yet, and in a meal the diary has.
 * One logged that day in a meal it is not planned in (it, or its line of the plan, was moved) is bought too.
 */
async function stillPlanned(db: Db, user: User, from: string, to: string, logged: { date: string; mealSlot: string; savedMealId: string | null }[]): Promise<Line[]> {
  const slots = new Set(user.settings.mealSlots.map((s) => s.id))
  const plan = (user.settings.mealPlan ?? []).filter((p) => slots.has(p.slot))
  if (!plan.length) return []
  const eaten = new Set(logged.map((e) => `${e.date} ${e.mealSlot} ${e.savedMealId}`))
  const waiting = (day: string) => {
    const lines = plan.filter((p) => p.days.includes(weekdayOf(day)))
    const open = lines.filter((p) => !p.skip?.includes(day) && !eaten.has(`${day} ${p.slot} ${p.mealId}`))
    // how many of a meal's waiting lines are logged elsewhere: a line that is skipped or logged accounts for one itself
    const moved = (mealId: string) => {
      const planned = lines.filter((p) => p.mealId === mealId)
      const elsewhere = new Set(logged.filter((e) => e.date === day && e.savedMealId === mealId && !planned.some((p) => p.slot === e.mealSlot)).map((e) => e.mealSlot))
      return elsewhere.size - planned.filter((p) => !open.includes(p)).length
    }
    return open.filter((p, i) => open.slice(0, i).filter((o) => o.mealId === p.mealId).length >= moved(p.mealId))
  }
  const meals = await db
    .select({ id: savedMeals.id, items: savedMeals.items })
    .from(savedMeals)
    .where(and(eq(savedMeals.userId, user.id), inArray(savedMeals.id, plan.map((p) => p.mealId))))
  const foods = new Map(meals.map((m) => [m.id, m.items.map(lineOf)]))
  return eachDay(from, to).flatMap((day) => waiting(day).flatMap((p) => foods.get(p.mealId) ?? []))
}

const lineOf = (i: SavedMealItem): Line => {
  const { equivalentQuantity, equivalentUnit } = computeEntry(i.snapshot, i.amount, i.unit)
  return { name: i.name, foodId: i.foodId, unit: equivalentUnit, quantity: equivalentQuantity }
}
