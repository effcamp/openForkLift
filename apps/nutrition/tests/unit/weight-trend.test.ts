import { describe, expect, it } from 'vitest'
import { weightTrend } from '@/lib/client/weightTrend'

const series = (start: number, perDay: number, days: number, every = 3) =>
  Array.from({ length: Math.floor(days / every) + 1 }, (_, i) => {
    const d = new Date(Date.parse('2026-10-10T12:00:00Z') - (days - i * every) * 86_400_000)
    return { date: d.toISOString().slice(0, 10), weightKg: start + perDay * i * every }
  })

describe('weight trend', () => {
  it('finds the weekly rate and when the goal is reached', () => {
    const t = weightTrend(series(82, -0.05, 28), 78, '2026-10-10')!
    expect(t.perWeek).toBeCloseTo(-0.35, 2)
    // today on the line is 80.6 kg, 2.6 kg to go at 0.05 kg a day = 52 days
    expect(t.eta).toBe('2026-12-01')
  })
  it('no date when moving away from the goal or barely moving', () => {
    expect(weightTrend(series(80, 0.05, 28), 75, '2026-10-10')!.eta).toBeNull()
    expect(weightTrend(series(80, 0.001, 28), 75, '2026-10-10')!.eta).toBeNull()
  })
  it('needs a few weigh-ins over at least a week', () => {
    expect(weightTrend(series(80, -0.1, 4, 2), 75, '2026-10-10')).toBeNull()
    expect(weightTrend([], 75, '2026-10-10')).toBeNull()
  })
})
