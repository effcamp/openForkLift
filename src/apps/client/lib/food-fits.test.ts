import { describe, expect, it } from 'vitest'
import { candidatesOf, mondayOf, remaining, weekSoFar, whatFits } from './food-fits.ts'
import type { Food } from '@forklift/contract/food/types'

const c = (name: string, energy: number, protein?: number) => ({ id: name, name, energy, protein })

describe('what fits now', () => {
  it('puts protein first when a lot of it is missing', () => {
    const picks = whatFits([c('Toast', 250, 8), c('Skyr', 130, 22), c('Chicken', 250, 45), c('Crisps', 500, 6)], {
      energy: 900,
      protein: 60
    })
    expect(picks.map(p => p.food.name)).toEqual(['Chicken', 'Skyr', 'Toast'])
    expect(picks[0]!.proteinShare).toBe(0.75)
    expect(picks[0]!.energyShare).toBeCloseTo(250 / 900)
  })
  it('leaves out what hardly helps, and says nothing when nothing does', () => {
    const coffee = c('Coffee', 5, 1)
    const milk = c('Milk', 50, 4)
    const left = { energy: 1500, protein: 128 }
    expect(whatFits([coffee, c('Eggs', 220, 19), milk], left).map(p => p.food.name)).toEqual(['Eggs'])
    expect(whatFits([coffee, milk], left)).toEqual([])
  })
  it('otherwise lands near the energy left, and never past it', () => {
    const picks = whatFits([c('Apple', 80, 0), c('Pasta', 600, 20), c('Sandwich', 300, 15), c('Big pizza', 1100, 40)], {
      energy: 500,
      protein: 5
    })
    expect(picks.map(p => p.food.name)).toEqual(['Sandwich', 'Apple'])
  })
  it('says nothing once the day is done, and each food once', () => {
    expect(whatFits([c('Apple', 50)], { energy: 60 })).toEqual([])
    expect(whatFits([c('Apple', 80), c('Apple', 80), c('Pear', 0)], { energy: 1000 }).map(p => p.food.name)).toEqual([
      'Apple'
    ])
  })
  it('works out what is left, unknown without a target', () => {
    expect(remaining({ energy: 1200, protein: 80 }, { energy: 2500, protein: 170 })).toEqual({
      energy: 1300,
      protein: 90
    })
    expect(remaining({ energy: 1200 }, { energy: 2500 })).toEqual({ energy: 1300, protein: undefined })
    expect(remaining({}, null)).toEqual({ energy: undefined, protein: undefined })
  })
  it('takes recent foods at their last portion', () => {
    const food = (id: string, last: Food['last']) =>
      ({
        id,
        name: id,
        brand: null,
        source: 'usda',
        basisUnit: 'g',
        nutrients: { energy: 200, protein: 10 },
        density: null,
        servings: [],
        defaultServingId: null,
        packageQuantity: null,
        packageUnit: null,
        last
      }) as Food
    const out = candidatesOf([food('a', { amount: 150, unit: 'g' }), food('b', null)])
    expect(out.map(x => [x.id, x.energy, x.protein])).toEqual([['a', 300, 15]])
  })
})

describe('this week so far', () => {
  it('starts the week on Monday', () => {
    expect(mondayOf('2026-12-14')).toBe('2026-12-14') // a Monday
    expect(mondayOf('2026-12-20')).toBe('2026-12-14') // Sunday
    expect(mondayOf('2027-01-01')).toBe('2026-12-28')
  })
  it('adds up the fully logged days from Monday to yesterday, two of them at least', () => {
    const d = (
      date: string,
      energy: number,
      extra: Partial<{ logged: boolean; incomplete: boolean; target: number | null }> = {}
    ) => ({ date, energy, logged: true, incomplete: false, target: 2500, ...extra })
    const days = [
      d('2026-12-13', 3000),
      d('2026-12-14', 2200),
      d('2026-12-15', 2160),
      d('2026-12-16', 900, { incomplete: true }),
      d('2026-12-17', 500),
      d('2026-12-18', 2000)
    ]
    expect(weekSoFar(days, '2026-12-18')).toEqual({ kcal: -640, days: 2 })
    expect(weekSoFar(days, '2026-12-15')).toBeNull()
    expect(weekSoFar([d('2026-12-14', 2600, { target: null }), d('2026-12-15', 2600)], '2026-12-16')).toBeNull()
  })
})
