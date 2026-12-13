import { describe, expect, it } from 'vitest'
import { findPatterns, type PatternDay, type PatternEntry } from '@/lib/patterns'

// four weeks from Monday 2026-09-07
const dates = Array.from({ length: 28 }, (_, i) => new Date(Date.UTC(2026, 8, 7 + i, 12)).toISOString().slice(0, 10))
const dow = (d: string) => new Date(d + 'T12:00:00Z').getUTCDay()

function person({ weekendExtra = 0, breakfastProtein = 30, fibre = 32, fridayOver = false }) {
  const days: PatternDay[] = []
  const entries: PatternEntry[] = []
  for (const date of dates) {
    const we = [0, 6].includes(dow(date))
    const extra = (we ? weekendExtra : 0) + (fridayOver && dow(date) === 5 ? 600 : 0)
    entries.push({ date, slot: 'breakfast', name: 'Skyr bowl', energy: 400, protein: breakfastProtein })
    entries.push({ date, slot: 'lunch', name: 'Chicken rice', energy: 700, protein: 50 })
    entries.push({ date, slot: 'dinner', name: 'Pasta', energy: 900 + extra, protein: 40 })
    days.push({ date, complete: true, energy: 2000 + extra, protein: breakfastProtein + 90, fibre, targetEnergy: 2000 })
  }
  return { days, entries }
}

describe('patterns', () => {
  it('stays quiet for a steady person', () => {
    const p = person({})
    const r = findPatterns(p.days, p.entries, 'breakfast')
    expect(r.ready).toBe(true)
    expect(r.patterns.map((x) => x.id)).toEqual(['topFoods'])
  })
  it('finds the weekend, the protein-free breakfast, the Friday and low fibre', () => {
    const p = person({ weekendExtra: 700, breakfastProtein: 5, fibre: 14, fridayOver: true })
    const r = findPatterns(p.days, p.entries, 'breakfast')
    const by = Object.fromEntries(r.patterns.map((x) => [x.id, x]))
    expect(by.weekend).toMatchObject({ diff: expect.any(Number) })
    expect((by.weekend as { diff: number }).diff).toBeGreaterThan(400)
    expect(by.proteinMeal).toMatchObject({ slot: 'breakfast' })
    expect(by.overDay).toMatchObject({ weekday: 5, times: 4 })
    expect(by.fibre).toMatchObject({ avg: 14 })
  })
  it('waits for two weeks of complete days', () => {
    const p = person({})
    const r = findPatterns(p.days.map((d, i) => ({ ...d, complete: i < 10 })), p.entries, 'breakfast')
    expect(r).toEqual({ ready: false, days: 10, patterns: [] })
  })
})
