import { expect, it } from 'vitest'
import { cameFrom, correctPath, correcting, detailsPath, foodListPath, isFoodTab } from './food-tabs.ts'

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

it('a food’s page and its form know the way back, and never one out of the food screens', () => {
  const query = (path: string) => new URLSearchParams(path.split('?')[1])
  const from = '/food/barcode/2001234510097?date=2026-12-15'
  expect(cameFrom(query(detailsPath('a', from)))).toBe(from)
  expect(correcting(query(correctPath({ id: 'a', source: 'off' }, from)))).toEqual({ details: from, copy: 'a' })
  expect(correcting(query(correctPath({ id: 'a', source: 'user' }, from)))).toEqual({ details: from, copy: null })
  for (const bad of ['//evil.example', 'https://evil.example', '/foods', '/settings'])
    expect(cameFrom(new URLSearchParams({ from: bad }))).toBeNull()
})
