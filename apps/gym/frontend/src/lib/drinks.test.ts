import { describe, expect, it } from 'vitest'
import { DRINKS, drinkById, drinkEntry, drinkNutrients, isAlcoholic, isPlain, litres, presetOf, sizeFor, thirdOf, waterProgress } from './drinks.ts'

const water = drinkById('water')!
const wine = drinkById('wine')!
const coffee = drinkById('coffee')!

describe('drink presets', () => {
  it('logs plain water as a measured zero, not an estimate', () => {
    const e = drinkEntry(water, 250, '2026-12-14', 'Water', 'Typical values')
    expect(e).toMatchObject({ date: '2026-12-14', mealSlot: 'drinks', amount: 250, unit: 'ml', sourceKind: 'drink', estimated: false })
    expect(e.snapshot).toMatchObject({ name: 'Water', source: 'drink', sourceId: 'water', basisUnit: 'ml' })
    expect(e.snapshot!.nutrients.energy).toBe(0)
    expect(e.snapshot!.nutrients.alcohol).toBe(0)
  })
  it('logs a drink with sugar, caffeine or alcohol as an estimate', () => {
    for (const d of DRINKS.filter(x => !isPlain(x))) expect(drinkEntry(d, 100, '2026-12-14', d.id, '').estimated).toBe(true)
  })
  it('works out what an amount holds, per 100 ml', () => {
    const n = drinkNutrients(wine, 150)
    expect(n.energy).toBeCloseTo(124.5)
    expect(n.alcohol).toBeCloseTo(15.9)
    expect(n.caffeine).toBeUndefined()
  })
  it('keeps the amount when the next drink offers it, else takes its second size', () => {
    expect(sizeFor(water, 500)).toBe(500)
    expect(sizeFor(coffee, 500)).toBe(150)
    expect(sizeFor(drinkById('beer')!, null)).toBe(500)
  })
  it('shows alcohol, else caffeine, as the third number', () => {
    expect(thirdOf(wine)).toBe('alcohol')
    expect(thirdOf(coffee)).toBe('caffeine')
    expect(thirdOf(drinkById('soda')!)).toBeNull()
    expect(isAlcoholic(wine)).toBe(true)
    expect(isAlcoholic(water)).toBe(false)
  })
  it('finds the preset an entry was logged from', () => {
    expect(presetOf({ snapshot: { source: 'drink', sourceId: 'tea', basisUnit: 'ml', nutrients: {} } as never })?.id).toBe('tea')
    expect(presetOf({ snapshot: { source: 'off', basisUnit: 'ml', nutrients: {} } })).toBeUndefined()
  })
})

describe('the water goal', () => {
  it('says how far along the goal the day is', () => {
    expect(waterProgress(1000, 2500)).toEqual({ ml: 1000, goal: 2500, share: 0.4, left: 1500, done: false })
  })
  it('caps the bar once the goal is reached', () => {
    expect(waterProgress(3000, 2500)).toMatchObject({ share: 1, left: 0, done: true })
  })
  it('has no bar without a goal', () => {
    expect(waterProgress(800, null)).toEqual({ ml: 800, goal: null, share: null, left: null, done: false })
    expect(waterProgress(800, 0).goal).toBeNull()
  })
  it('writes litres with at most two decimals', () => {
    expect(litres(1250)).toBe(1.25)
    expect(litres(2000)).toBe(2)
    expect(litres(333)).toBe(0.33)
  })
})
