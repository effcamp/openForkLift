import { expect, it } from 'vitest'
import { fabShows } from './fab.ts'

const step = (from: number, to: number) => ({ from, to, end: 2000, screen: 800 })

it('steps aside on the way down and is back on the way up', () => {
  expect(fabShows(true, step(300, 330))).toBe(false)
  expect(fabShows(false, step(330, 300))).toBe(true)
})

it('does not flicker on a finger that only trembles', () => {
  expect(fabShows(true, step(300, 304))).toBe(true)
  expect(fabShows(false, step(304, 300))).toBe(false)
})

it('always shows at the top and at the end', () => {
  expect(fabShows(false, step(20, 30))).toBe(true)
  expect(fabShows(false, step(1960, 2000))).toBe(true)
  // a page too short to scroll
  expect(fabShows(false, { from: 0, to: 0, end: 0, screen: 800 })).toBe(true)
})

it('stays as it was when the app puts the page back where it was', () => {
  expect(fabShows(true, step(0, 900))).toBe(true)
})
