import { describe, expect, it } from 'vitest'
import { whatFits } from '@/lib/client/suggest'

const foods = [
  { id: '1', name: 'Skyr 250 g', energy: 160, protein: 27 },
  { id: '2', name: 'Croissant', energy: 280, protein: 6 },
  { id: '3', name: 'Chicken breast 200 g', energy: 330, protein: 62 },
  { id: '4', name: 'Pizza', energy: 1100, protein: 45 },
  { id: '5', name: 'Banana', energy: 105, protein: 1.3 },
  { id: '6', name: 'Mystery', energy: undefined, protein: 10 },
]

describe('what fits', () => {
  it('puts lean protein first when a lot of protein is missing, never more energy than is left', () => {
    const r = whatFits(foods, { energy: 700, protein: 80 })
    expect(r.map((p) => p.food.name)).toEqual(['Chicken breast 200 g', 'Skyr 250 g', 'Croissant'])
    expect(r.some((p) => p.food.name === 'Pizza')).toBe(false)
    expect(r[0].proteinShare).toBeCloseTo(62 / 80)
  })
  it('without much protein missing, picks what uses the energy left sensibly', () => {
    const r = whatFits(foods, { energy: 400, protein: 5 })
    expect(r[0].food.name).toBe('Chicken breast 200 g')
    expect(r.every((p) => p.food.energy! <= 420)).toBe(true)
  })
  it('stays quiet when the day is done or nothing fits', () => {
    expect(whatFits(foods, { energy: 50, protein: 30 })).toEqual([])
    expect(whatFits([{ id: 'x', name: 'Pizza', energy: 1100, protein: 45 }], { energy: 500 })).toEqual([])
  })
})
