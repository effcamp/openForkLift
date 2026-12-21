// "Usually with": foods that keep showing up in the same meal as something already in it (the coffee
// that comes with the toast). From the last 90 days, at least three times and in at least half of the
// meals with that food. Your usual amount comes along.
// The app no longer shows these (#417). Kept for older apps, which still ask for them.
import { and, eq, gte, isNotNull, lte } from 'drizzle-orm'
import type { Db } from '@/db'
import { diaryEntries } from '@/db/schema'
import { DRINKS_SLOT } from './service'

const LOOK_BACK = 90

export interface Companion {
  foodId: string
  name: string
  amount: number
  unit: string
  energy: number | null
  with: string
}

const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)

// The foods that come with this meal's foods in past meals, each with its share and what it comes with.
function usualWith(here: { foodId: string | null; name: string }[], meals: Map<string, Set<string>>): Map<string, { score: number; with: string }> {
  const inMeal = new Set(here.map((e) => e.foodId!))
  const found = new Map<string, { score: number; with: string }>()
  for (const anchor of here) {
    const withAnchor = [...meals.values()].filter((m) => m.has(anchor.foodId!))
    if (withAnchor.length < 3) continue
    const counts = new Map<string, number>()
    for (const m of withAnchor) for (const f of m) if (!inMeal.has(f)) counts.set(f, (counts.get(f) ?? 0) + 1)
    for (const [f, n] of counts) {
      const share = n / withAnchor.length
      if (n >= 3 && share >= 0.5 && share > (found.get(f)?.score ?? 0)) found.set(f, { score: share, with: anchor.name })
    }
  }
  return found
}

export async function companions(db: Db, userId: string, date: string): Promise<Record<string, Companion[]>> {
  const today = await db
    .select({ slot: diaryEntries.mealSlot, foodId: diaryEntries.foodId, name: diaryEntries.name })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), eq(diaryEntries.date, date), isNotNull(diaryEntries.foodId)))
  if (!today.length) return {}
  const past = await db
    .select({ date: diaryEntries.date, slot: diaryEntries.mealSlot, foodId: diaryEntries.foodId, name: diaryEntries.name, amount: diaryEntries.amount, unit: diaryEntries.unit, energy: diaryEntries.nutrients })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), gte(diaryEntries.date, addDays(date, -LOOK_BACK)), lte(diaryEntries.date, addDays(date, -1)), isNotNull(diaryEntries.foodId)))
  // past meals as sets of foods, the latest entry of each food for its usual amount
  const meals = new Map<string, Set<string>>()
  const lastOf = new Map<string, (typeof past)[number]>()
  for (const e of past) {
    if (e.slot === DRINKS_SLOT) continue
    const k = `${e.date}|${e.slot}`
    meals.set(k, (meals.get(k) ?? new Set()).add(e.foodId!))
    const had = lastOf.get(e.foodId!)
    if (!had || had.date <= e.date) lastOf.set(e.foodId!, e)
  }
  const out: Record<string, Companion[]> = {}
  for (const slot of new Set(today.map((e) => e.slot))) {
    if (slot === DRINKS_SLOT) continue
    const found = usualWith(today.filter((e) => e.slot === slot), meals)
    const list = [...found.entries()]
      .sort((a, b) => b[1].score - a[1].score)
      .slice(0, 2)
      .map(([f, v]) => {
        const e = lastOf.get(f)!
        return { foodId: f, name: e.name, amount: e.amount, unit: e.unit, energy: e.energy.energy ?? null, with: v.with }
      })
    if (list.length) out[slot] = list
  }
  return out
}
