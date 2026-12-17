// Food next to weight (docs/design/FOOD_AND_WEIGHT.md): the check-in's burn and trend weight with the
// scale's body fat, day by day and week by week, and whether the two agree.
import type { FoodWeight } from '@forklift/contract/food/types'
import type { Db } from '@/db'
import { fatDirection, fatTrend, pairWeeks, verdictOf, waitFor, type PairDay } from '@/lib/food-weight'
import { body } from '@/modules/body/source'
import type { User } from '@/server/user'
import { burnOf, READY } from './service'

const round2 = (v: number) => Math.round(v * 100) / 100

/** `from`: the first day to answer; the verdict and the trends read the whole history either way. */
export async function foodWeight(db: Db, owner: User, today: string, from?: string): Promise<FoodWeight> {
  const { user, to, logged, first, days: known, prior, est, trendKg, ready, missing } = await burnOf(db, owner, today)
  const food = new Map(logged.map((d) => [d.date, d]))
  const fats = new Map(first ? (await body().fat?.(db, owner.id, first, to))?.map((r) => [r.date, r.pct]) : [])
  const days: PairDay[] = known.map((d) => {
    const ate = food.get(d.date)
    return { ...d, fatPct: fats.get(d.date), estimated: ate?.kcal ? ate.guessed / ate.kcal : 0 }
  })
  const weeks = first ? pairWeeks(days, est.points) : []
  const verdict = verdictOf(weeks)
  const fat = fatTrend(days)
  const mealName = new Map(user.settings.mealSlots.map((m) => [m.id, m.name]))
  const since = from ?? ''
  return {
    today,
    ready,
    burn: est.tdee,
    trendKg,
    missing,
    first,
    days: (first ? days : []).flatMap((d, i) => {
      if (d.date < since) return []
      const ate = food.get(d.date)
      const p = est.points[i]
      const pct = fat[i]
      return [
        {
          date: d.date,
          weightKg: d.weightKg ?? null,
          fatPct: d.fatPct ?? null,
          trendKg: p.trendKg,
          fatTrendPct: pct === null ? null : round2(pct),
          kcal: ate ? Math.round(ate.kcal) : null,
          full: d.intake !== undefined,
          open: ate?.open.map((id) => mealName.get(id) ?? id) ?? [],
          burn: p.confidence >= READY ? p.tdee : null,
        },
      ]
    }),
    weeks: weeks.filter((w) => w.to >= since),
    verdict,
    wait: ready && !verdict ? waitFor(days, prior, weeks) : null,
    fat: first ? fatDirection(days, est.points) : null,
  }
}
