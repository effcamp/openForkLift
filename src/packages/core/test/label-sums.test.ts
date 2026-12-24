import { expect, it } from 'vitest'
import { heavierThan, partsOver } from '../label-sums.ts'

it('names a line whose parts are more than it', () => {
  expect(partsOver({ fat: 5, saturated_fat: 3, trans_fat: 2.8, carbohydrate: 20, fibre: 4, sugars: 9 })).toEqual([])
  expect(partsOver({ fat: 5, saturated_fat: 8, carbohydrate: 20, sugars: 30 })).toEqual([
    'fat',
    'saturated_fat',
    'carbohydrate',
    'sugars'
  ])
  expect(partsOver({ sugars: 30 })).toEqual([]) // not known is not 0
})
it('knows when there is more in a food than it weighs', () => {
  expect(heavierThan({ fat: 20, carbohydrate: 70, protein: 11 }, 100)).toBe(false)
  expect(heavierThan({ fat: 20, carbohydrate: 90, protein: 30 }, 100)).toBe(true)
  expect(heavierThan({ fat: 20 }, 100)).toBe(false)
})
