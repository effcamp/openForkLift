// Simulated people, whose real burn and real intake are known, so the verdict can be checked.
import { describe, expect, it } from 'vitest'
import { estimateExpenditure } from '@/lib/expenditure'
import { fatDirection, pairWeeks, verdictOf, waitFor, type PairDay } from '@/lib/food-weight'

const PRIOR = 2300
interface Person {
  days: number
  /** kcal planned for a day */
  eats: (i: number) => number
  burns?: number
  /** kcal eaten and not logged */
  forgets?: (i: number) => number
  logs?: (i: number) => boolean
  weighs?: (i: number) => boolean
  /** kg of water on top */
  water?: (i: number) => number
  fat?: (i: number) => number
  seed?: number
}

const iso = (i: number) => new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10) // day 0 is a Monday

/** Days with the ups and downs of real ones: intake, water from day to day, and a forgotten one now and then. */
function live({ days, eats, burns = 2600, forgets, logs, weighs, water, fat, seed = 1 }: Person): PairDay[] {
  let x = seed * 7919
  const random = () => (x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296
  const noise = () => Array.from({ length: 12 }, random).reduce((a, v) => a + v, -6)
  for (let i = 0; i < 20; i++) random()
  let kg = 86
  let wobble = 0
  return Array.from({ length: days }, (_, i) => {
    const eaten = eats(i) + noise() * 250
    kg += (eaten - burns) / 7700
    wobble = wobble * 0.6 + noise() * 0.4
    const logged = (logs?.(i) ?? true) && random() < 0.93
    const weighed = (weighs?.(i) ?? true) && random() < 0.85
    return {
      date: iso(i),
      intake: logged ? eaten - (forgets?.(i) ?? 0) : undefined,
      weightKg: weighed ? Math.round((kg + wobble + (water?.(i) ?? 0)) * 10) / 10 : undefined,
      fatPct: weighed && fat ? fat(i) + noise() * 0.4 : undefined,
    }
  })
}
const weeksFor = (d: PairDay[]) => pairWeeks(d, estimateExpenditure(d, PRIOR).points)
const verdictFor = (p: Person) => verdictOf(weeksFor(live(p)))
/** The verdicts of a hundred such people. */
const crowd = (p: Person) => Array.from({ length: 100 }, (_, seed) => verdictFor({ ...p, seed: seed + 1 }))
const share = (v: ReturnType<typeof crowd>, kind: string | null) => v.filter((x) => (x?.kind ?? null) === kind).length / v.length

describe('verdictOf', () => {
  it('says they agree, or roughly, for people who log everything', () => {
    for (const kcal of [2600, 2150]) {
      const all = crowd({ days: 84, eats: () => kcal })
      expect(share(all, 'apart')).toBeLessThan(0.08)
      expect(share(all, null)).toBeLessThan(0.1)
    }
  })

  it('finds 300 kcal a day that stopped being logged, and points the right way', () => {
    const all = crowd({ days: 84, eats: () => 2300, forgets: (i) => (i >= 56 ? 300 : 0) }).flatMap((v) => v ?? [])
    const gap = all.reduce((a, v) => a + v.gapKcal, 0) / all.length
    expect(gap).toBeGreaterThan(180)
    expect(gap).toBeLessThan(380)
  })

  it('is not fooled by weekends nobody logs: the days that are logged agree with themselves', () => {
    const all = crowd({ days: 84, eats: () => 2300, logs: (i) => i % 7 < 5 })
    expect(share(all, 'apart')).toBeLessThan(0.1)
  })

  it('still works with a weigh-in every third day, only less surely', () => {
    const all = crowd({ days: 84, eats: () => 2300, weighs: (i) => i % 3 === 0 })
    expect(share(all, 'apart')).toBeLessThan(0.2)
  })

  it('says nothing right after a month without logging, nor before the burn is known', () => {
    expect(share(crowd({ days: 91, eats: () => 2400, logs: (i) => i < 35 || i >= 63 }), null)).toBeGreaterThan(0.9)
    expect(verdictFor({ days: 35, eats: () => 2400 })).toBeNull()
  })

  it('does not take a kilo of water for a kilo of food', () => {
    // it comes over a few days in the last week and is gone in the trend's eyes as little as it can be
    const all = crowd({ days: 84, eats: () => 2600, water: (i) => (i >= 80 ? 1 : 0) })
    expect(share(all, 'apart')).toBeLessThan(0.1)
  })

  it('leaves out the first weeks of eating a lot less', () => {
    const weeks = weeksFor(live({ days: 84, eats: (i) => (i < 63 ? 2700 : 2000) }))
    expect(weeks.map((w) => w.settling).slice(7)).toEqual([false, false, true, true, false])
  })
})

describe('pairWeeks', () => {
  const days = live({ days: 80, eats: () => 2300, logs: (i) => i < 63 || i > 67 })
  const weeks = weeksFor(days)

  it('cuts weeks from Monday and marks the one still running', () => {
    expect(weeks.map((w) => [w.from, w.to, w.done]).slice(-2)).toEqual([
      [iso(70), iso(76), true],
      [iso(77), iso(79), false],
    ])
  })

  it('compares with the burn from before the week, not one the week is already in', () => {
    const { points } = estimateExpenditure(days, PRIOR)
    expect(weeks[8].burn).toBe(points[8 * 7 - 1].tdee)
    expect(weeks[0].burn).toBeNull()
  })

  it('makes no claim about a week with too few full days', () => {
    expect(weeks[9]).toMatchObject({ counts: false, expectedKg: null, changeKg: null })
    expect(weeks[8].counts).toBe(true)
  })
})

describe('waitFor', () => {
  it('counts the weeks until there is a verdict, fewer as they pass', () => {
    const wait = (days: number) => {
      const d = live({ days, eats: () => 2300 })
      return waitFor(d, PRIOR, weeksFor(d))
    }
    const early = wait(28)
    const later = wait(42)
    expect(early.reason).toBe('early')
    expect(early.weeks).toBeGreaterThan(later.weeks ?? 99)
    expect(later.weeks).toBeGreaterThan(0)
  })

  it('tells weeks with holes from eating that just changed', () => {
    const of = (p: Person) => {
      const d = live(p)
      return waitFor(d, PRIOR, weeksFor(d)).reason
    }
    expect(of({ days: 84, eats: () => 2300, logs: (i) => i < 63 || i % 7 < 2 })).toBe('gaps')
    expect(of({ days: 84, eats: (i) => (i < 70 ? 2700 : 2000) })).toBe('settling')
  })
})

describe('fatDirection', () => {
  const of = (p: Person) => {
    const d = live(p)
    return fatDirection(d, estimateExpenditure(d, PRIOR).points)
  }
  it('follows the trend of body fat and splits the weight', () => {
    const down = of({ days: 84, eats: () => 2100, fat: (i) => 25 - i * 0.04 })
    expect(down).toMatchObject({ direction: 'down' })
    expect((down?.fatKg ?? 0) + (down?.leanKg ?? 0)).toBeCloseTo(82, -1)
    expect(down?.fatChangeKg).toBeLessThan(0)
    expect(of({ days: 84, eats: () => 2600, fat: () => 22 })).toMatchObject({ direction: 'steady' })
  })
  it('waits for four weeks and eight readings', () => {
    expect(of({ days: 27, eats: () => 2600, fat: () => 22 })).toBeNull()
    expect(of({ days: 84, eats: () => 2600, fat: () => 22, weighs: (i) => i % 7 === 0 })).toBeNull()
    expect(of({ days: 84, eats: () => 2600 })).toBeNull()
  })
})
