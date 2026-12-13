// Drinks as quick presets. Water and sparkling water are zero across the board; the others use typical values
// per 100 ml (rounded from USDA reference data) and are logged as estimates, so a specific product
// from the catalogue or a scan is always the more exact choice. Everything lands in the drinks
// slot of the diary, where its volume counts toward the water goal and its sugar, caffeine and
// alcohol toward the day's totals.
import type { NutrientMap } from '@/lib/nutrients/registry'

export interface DrinkKind {
  id: string
  icon: string
  tint: string
  per100: NutrientMap
  sizes: number[]
}

// zero is a measured zero here (water has no energy, protein, fat, sugar or alcohol), so plain
// water never makes a day's totals look incomplete
const ZERO = { energy: 0, protein: 0, carbohydrate: 0, fat: 0, sugars: 0, fibre: 0, alcohol: 0 }

export const DRINKS: DrinkKind[] = [
  { id: 'water', icon: 'glass', tint: 'var(--rc-sky)', per100: { ...ZERO }, sizes: [250, 330, 500, 750, 1000] },
  { id: 'sparkling', icon: 'bubbles', tint: 'var(--teal)', per100: { ...ZERO }, sizes: [250, 330, 500, 1000] },
  { id: 'tea', icon: 'cup', tint: 'var(--green)', per100: { ...ZERO, energy: 1, carbohydrate: 0.3, caffeine: 20 }, sizes: [200, 300, 500] },
  { id: 'coffee', icon: 'cup', tint: '#a2785c', per100: { ...ZERO, energy: 1, protein: 0.1, caffeine: 40 }, sizes: [30, 150, 250, 350] },
  { id: 'soda', icon: 'can', tint: 'var(--red)', per100: { ...ZERO, energy: 42, carbohydrate: 10.6, sugars: 10.6 }, sizes: [250, 330, 500] },
  { id: 'diet', icon: 'can', tint: 'var(--grey)', per100: { ...ZERO, energy: 0.3 }, sizes: [250, 330, 500] },
  { id: 'juice', icon: 'juice', tint: 'var(--orange)', per100: { ...ZERO, energy: 45, protein: 0.7, fat: 0.2, carbohydrate: 10.4, sugars: 8.4, fibre: 0.2 }, sizes: [200, 250, 330] },
  { id: 'energy', icon: 'bolt', tint: 'var(--yellow)', per100: { ...ZERO, energy: 45, carbohydrate: 11, sugars: 11, caffeine: 32 }, sizes: [250, 355, 500] },
  { id: 'beer', icon: 'beer', tint: '#e0a800', per100: { ...ZERO, energy: 43, protein: 0.5, carbohydrate: 3.6, alcohol: 3.9 }, sizes: [330, 500] },
  { id: 'wine', icon: 'wine', tint: '#d4508c', per100: { ...ZERO, energy: 83, protein: 0.1, carbohydrate: 2.6, sugars: 0.8, alcohol: 10.6 }, sizes: [100, 150, 200] },
  { id: 'spirits', icon: 'shot', tint: 'var(--purple)', per100: { ...ZERO, energy: 231, alcohol: 33.4 }, sizes: [20, 40] },
]

/** water and sparkling water: nothing to estimate */
export const isPlain = (d: DrinkKind) => d.id === 'water' || d.id === 'sparkling'

/** The diary entry body for a preset drink of `ml`. */
export function drinkEntry(d: DrinkKind, ml: number, date: string, name: string, attribution: string) {
  return {
    date,
    mealSlot: 'drinks',
    amount: ml,
    unit: 'ml',
    sourceKind: 'drink',
    estimated: !isPlain(d),
    snapshot: {
      name,
      source: 'drink',
      sourceId: d.id,
      basisUnit: 'ml' as const,
      nutrients: d.per100,
      servings: [],
      license: null,
      attribution,
    },
  }
}
