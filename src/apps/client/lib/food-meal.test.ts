import { describe, expect, it } from 'vitest'
import { nutrientGroups } from './food-meal.ts'
import type { NutrientTotals } from '@forklift/contract/food/types'

const sum = (totals: NutrientTotals['totals'], flags: NutrientTotals['flags'] = {}): NutrientTotals => ({
  totals,
  flags,
  missing: {},
  count: 2
})

describe('nutrientGroups', () => {
  it('lists what the foods state, in label order and in its group', () => {
    const g = nutrientGroups(sum({ energy: 400, vitamin_c: 12, sodium: 300, sugars: 8, fibre: 5 }))
    expect(g.map(x => [x.id, x.lines.map(l => l.code)])).toEqual([
      ['detail', ['fibre', 'sugars']],
      ['minerals', ['sodium']],
      ['vitamins', ['vitamin_c']]
    ])
    expect(g[1]?.lines[0]).toEqual({ code: 'sodium', unit: 'mg', value: 300, atLeast: false })
  })

  it('marks a sum some foods did not state as a lower bound', () => {
    expect(nutrientGroups(sum({ iron: 2 }, { iron: 'partial' }))[0]?.lines[0]?.atLeast).toBe(true)
  })

  it('keeps a stated zero, and leaves out the unknown and "at least 0"', () => {
    const g = nutrientGroups(sum({ sugars: 0, iron: 0, zinc: 0.01 }, { iron: 'partial', zinc: 'partial' }))
    expect(g).toEqual([{ id: 'detail', lines: [{ code: 'sugars', unit: 'g', value: 0, atLeast: false }] }])
  })

  it('has nothing to say about a meal that only knows its energy', () => {
    expect(nutrientGroups(sum({ energy: 650 }))).toEqual([])
  })
})
