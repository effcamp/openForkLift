import { expect, it } from 'vitest'
import { swipeStep } from './use-day-swipe.ts'

it('goes a day on to the left and a day back to the right', () => {
  expect(swipeStep(-120, 600, 360)).toBe(1)
  expect(swipeStep(120, 600, 360)).toBe(-1)
})

it('stays for a short slow drag, and goes for a short flick', () => {
  expect(swipeStep(-50, 600, 360)).toBe(0)
  expect(swipeStep(-50, 80, 360)).toBe(1)
  expect(swipeStep(-15, 10, 360)).toBe(0)
})
