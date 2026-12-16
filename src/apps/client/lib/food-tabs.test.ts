import { expect, it } from 'vitest'
import { foodListPath, isFoodTab } from './food-tabs.ts'

it('knows the three tabs from the pages opened on them', () => {
  for (const p of ['/food', '/food/', '/food/foods', '/food/targets']) expect(isFoodTab(p)).toBe(true)
  for (const p of ['/food/add', '/food/foods/new', '/food/targets/setup', '/home', '/plan'])
    expect(isFoodTab(p)).toBe(false)
})

it('goes back to the list a form was opened from', () => {
  const back = (q: string) => foodListPath(new URLSearchParams(q), 'recipes')
  expect(back('')).toBe('/food/add?view=recipes')
  expect(back('meal=dinner&view=recipes')).toBe('/food/add?meal=dinner&view=recipes')
  expect(back('view=recipes&tab=foods')).toBe('/food/foods?view=recipes')
})
