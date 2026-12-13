// Patterns in the last eight weeks that are worth a sentence: the weekend that eats the deficit,
// a breakfast without protein, the weekday that keeps going over, the few foods carrying most of
// the calories, fibre. Only on complete days, and only when the difference is big enough to matter.

export interface PatternDay {
  date: string
  complete: boolean
  energy?: number
  protein?: number
  fibre?: number
  targetEnergy?: number | null
}

export interface PatternEntry {
  date: string
  slot: string
  name: string
  energy?: number
  protein?: number
}

export type Pattern =
  | { id: 'weekend'; weekend: number; weekday: number; diff: number }
  | { id: 'proteinMeal'; slot: string; share: number }
  | { id: 'overDay'; weekday: number; times: number }
  | { id: 'topFoods'; items: { name: string; share: number }[] }
  | { id: 'fibre'; avg: number }

export const MIN_DAYS = 14

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
const weekday = (iso: string) => new Date(iso + 'T12:00:00Z').getUTCDay()

export function findPatterns(days: PatternDay[], entries: PatternEntry[], firstSlot: string | undefined): { ready: boolean; days: number; patterns: Pattern[] } {
  const done = days.filter((d) => d.complete && d.energy !== undefined)
  if (done.length < MIN_DAYS) return { ready: false, days: done.length, patterns: [] }
  const doneSet = new Set(done.map((d) => d.date))
  const out: Pattern[] = []

  // weekends: Saturday and Sunday against Monday to Friday
  const we = done.filter((d) => [0, 6].includes(weekday(d.date))).map((d) => d.energy!)
  const wd = done.filter((d) => ![0, 6].includes(weekday(d.date))).map((d) => d.energy!)
  if (we.length >= 4 && wd.length >= 8) {
    const diff = avg(we) - avg(wd)
    if (Math.abs(diff) >= 250) out.push({ id: 'weekend', weekend: Math.round(avg(we)), weekday: Math.round(avg(wd)), diff: Math.round(diff) })
  }

  // protein at the first meal of the day, where most people under-eat it
  if (firstSlot) {
    const mine = entries.filter((e) => doneSet.has(e.date))
    const total = mine.reduce((a, e) => a + (e.protein ?? 0), 0)
    const first = mine.filter((e) => e.slot === firstSlot).reduce((a, e) => a + (e.protein ?? 0), 0)
    const daysWithFirst = new Set(mine.filter((e) => e.slot === firstSlot).map((e) => e.date)).size
    if (total > 0 && daysWithFirst >= done.length / 2 && first / total < 0.15) out.push({ id: 'proteinMeal', slot: firstSlot, share: Math.round((first / total) * 100) / 100 })
  }

  // the weekday that goes over the target most often
  const over = new Map<number, number>()
  for (const d of done) if (d.targetEnergy && d.energy! > d.targetEnergy * 1.1) over.set(weekday(d.date), (over.get(weekday(d.date)) ?? 0) + 1)
  const ranked = [...over.entries()].sort((a, b) => b[1] - a[1])
  if (ranked.length && ranked[0][1] >= 3) {
    const rest = [0, 1, 2, 3, 4, 5, 6].filter((w) => w !== ranked[0][0]).map((w) => over.get(w) ?? 0)
    // a Saturday or Sunday is already said by the weekend line
    const weekendSaid = out.some((p) => p.id === 'weekend') && [0, 6].includes(ranked[0][0])
    if (!weekendSaid && ranked[0][1] >= 2 * Math.max(1, avg(rest))) out.push({ id: 'overDay', weekday: ranked[0][0], times: ranked[0][1] })
  }

  // a few foods carrying a big share of the calories (good to know which portion to weigh carefully)
  const byFood = new Map<string, number>()
  let energy = 0
  for (const e of entries) {
    if (!doneSet.has(e.date) || !e.energy) continue
    byFood.set(e.name, (byFood.get(e.name) ?? 0) + e.energy)
    energy += e.energy
  }
  const top = [...byFood.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, v]) => ({ name, share: Math.round((v / energy) * 100) / 100 }))
  if (top.length && top[0].share >= 0.08) out.push({ id: 'topFoods', items: top })

  // fibre: about 30 g a day is the usual adult goal
  const fibre = done.filter((d) => d.fibre !== undefined).map((d) => d.fibre!)
  if (fibre.length >= MIN_DAYS / 2 && avg(fibre) < 25) out.push({ id: 'fibre', avg: Math.round(avg(fibre)) })

  return { ready: true, days: done.length, patterns: out }
}
