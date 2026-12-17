import { describe, expect, it } from 'vitest'
import { consecutiveDays, estimateExpenditure, proposeTargets, trendWeights, type ExpDay } from '@/lib/expenditure'

// a small seeded random number generator, so the simulated person is the same on every run
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

/** Someone with a true expenditure, eating around `eat`, weighing in with water noise, logging some days. */
function simulate(o: { days: number; trueTdee: number; eat: number; startKg: number; logShare: number; weighShare: number; noiseKg: number; seed: number }): ExpDay[] {
  const r = rng(o.seed)
  let kg = o.startKg
  const out: ExpDay[] = []
  for (let i = 0; i < o.days; i++) {
    const intake = o.eat + (r() - 0.5) * 600
    kg += (intake - o.trueTdee) / 7700
    const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)
    out.push({ date, intake: r() < o.logShare ? intake : undefined, weightKg: r() < o.weighShare ? kg + (r() - 0.5) * 2 * o.noiseKg : undefined })
  }
  return out
}

describe('trend weight', () => {
  it('smooths day-to-day water and clamps a single wild weigh-in', () => {
    const t = trendWeights([{ date: 'a', weightKg: 80 }, { date: 'b', weightKg: 81 }, { date: 'c', weightKg: 95 }])
    expect(t[1]).toBeCloseTo(80.1, 5)
    expect(t[2]!).toBeLessThan(80.4) // +14 kg is clamped to +2.5 %, then 10 % of that
  })
  it('carries the trend over days without a weigh-in', () => {
    expect(trendWeights([{ date: 'a' }, { date: 'b', weightKg: 70 }, { date: 'c' }])).toEqual([null, 70, 70])
  })
})

describe('adaptive expenditure', () => {
  it('finds the real burn from a wrong starting guess within ~150 kcal in 8 weeks', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const days = simulate({ days: 56, trueTdee: 2600, eat: 2100, startKg: 85, logShare: 0.8, weighShare: 0.7, noiseKg: 0.8, seed })
      const r = estimateExpenditure(days, 2150)
      expect(Math.abs(r.tdee - 2600)).toBeLessThan(150)
      expect(r.confidence).toBeGreaterThan(0.5)
    }
  })
  it('says what the window alone points to, so the explanation can show the gap to a young estimate', () => {
    const days = simulate({ days: 21, trueTdee: 1500, eat: 1500, startKg: 68, logShare: 1, weighShare: 1, noiseKg: 0.2, seed: 4 })
    const r = estimateExpenditure(days, 2200)
    expect(r.basis).not.toBeNull()
    expect(Math.abs(r.basis!.observed - 1500)).toBeLessThan(250)
    expect(r.tdee).toBeGreaterThan(r.basis!.observed + 200) // the estimate is still on its way down
  })
  it('also works for a bulk', () => {
    const days = simulate({ days: 56, trueTdee: 2800, eat: 3100, startKg: 75, logShare: 0.85, weighShare: 0.8, noiseKg: 0.6, seed: 9 })
    expect(Math.abs(estimateExpenditure(days, 3200).tdee - 2800)).toBeLessThan(150)
  })
  it('stays calm: once settled it moves only a little from day to day', () => {
    const days = simulate({ days: 70, trueTdee: 2500, eat: 2500, startKg: 80, logShare: 0.9, weighShare: 0.9, noiseKg: 1, seed: 7 })
    const pts = estimateExpenditure(days, 2500).points.slice(35)
    const maxStep = Math.max(...pts.slice(1).map((p, i) => Math.abs(p.tdee - pts[i].tdee)))
    expect(maxStep).toBeLessThanOrEqual(26) // the 1 % cap
  })
  it('keeps the starting guess without enough logged days or weigh-ins', () => {
    const sparse = simulate({ days: 30, trueTdee: 2600, eat: 2000, startKg: 85, logShare: 0.3, weighShare: 0.7, noiseKg: 0.5, seed: 3 })
    const r = estimateExpenditure(sparse, 2300)
    expect(r.tdee).toBe(2300)
    expect(r.basis).toBeNull()
    const noWeight = simulate({ days: 30, trueTdee: 2600, eat: 2000, startKg: 85, logShare: 1, weighShare: 0, noiseKg: 0, seed: 3 })
    expect(estimateExpenditure(noWeight, 2300).tdee).toBe(2300)
  })
  it('is less sure after a gap, and starts counting on the old number again from there', () => {
    const good = simulate({ days: 42, trueTdee: 2500, eat: 2300, startKg: 80, logShare: 1, weighShare: 1, noiseKg: 0.4, seed: 5 })
    const gap = simulate({ days: 30, trueTdee: 2500, eat: 2300, startKg: 79, logShare: 0, weighShare: 0, noiseKg: 0, seed: 5 })
    const before = estimateExpenditure(good, 2400)
    const after = estimateExpenditure([...good, ...gap], 2400)
    expect(before.confidence).toBeGreaterThan(0.9)
    expect(after.confidence).toBeLessThan(0.5)
    // a week off hardly matters
    expect(estimateExpenditure([...good, ...gap.slice(0, 7)], 2400).confidence).toBeGreaterThan(0.8)
  })
  it('walks consecutive days from a sparse map', () => {
    const d = consecutiveDays('2026-02-27', '2026-03-02', new Map([['2026-03-01', { weightKg: 80 }]]))
    expect(d.map((x) => x.date)).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02'])
    expect(d[2].weightKg).toBe(80)
  })
})

describe('check-in proposal', () => {
  it('moves halfway to expenditure plus the pace, keeps protein, carbs take the rest', () => {
    const p = proposeTargets({ tdee: 2800, trendKg: 85, kgPerWeek: -0.5, current: { energy: 2000, protein: 170, fat: 70 }, floor: 1500 })
    expect(p.raw).toBe(2250) // 2800 - 550
    expect(p.energy).toBe(2130) // halfway from 2000
    expect(p.protein).toBe(170)
    expect(p.fat).toBe(70)
    expect(p.carbohydrate).toBe(Math.round((2130 - 680 - 630) / 4 / 5) * 5)
    expect(p.steady).toBe(false)
  })
  it('says "steady" for changes under 50 kcal and respects the floor', () => {
    expect(proposeTargets({ tdee: 2520, trendKg: 80, kgPerWeek: 0, current: { energy: 2500 }, floor: 1500 })).toMatchObject({ energy: 2500, steady: true })
    expect(proposeTargets({ tdee: 1600, trendKg: 60, kgPerWeek: -0.75, current: {}, floor: 1500 }).energy).toBe(1500)
  })
  it('per-kg macros follow the trend weight, and give way when the energy is too small for them', () => {
    const p = proposeTargets({ tdee: 2800, trendKg: 82, kgPerWeek: -0.5, current: { energy: 2300, protein: 180, fat: 90 }, floor: 1500, perKg: { protein: 2.2, fat: 0.8 } })
    expect(p.protein).toBe(180) // 2.2 x 82 = 180.4
    expect(p.fat).toBe(65) // 0.8 x 82 = 65.6
    expect(p.protein * 4 + p.fat * 9 + p.carbohydrate * 4).toBeLessThanOrEqual(p.energy + 20)
    const lighter = proposeTargets({ tdee: 2800, trendKg: 75, kgPerWeek: -0.5, current: { energy: 2300, protein: 180, fat: 90 }, floor: 1500, perKg: { protein: 2.2, fat: 0.8 } })
    expect(lighter.protein).toBe(165)
    const tight = proposeTargets({ tdee: 1500, trendKg: 120, kgPerWeek: -1, current: {}, floor: 1200, perKg: { protein: 3, fat: 2 } })
    expect(tight.protein * 4 + tight.fat * 9).toBeLessThanOrEqual(tight.energy)
    expect(tight.carbohydrate).toBe(0)
  })
})
