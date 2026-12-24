import { expect, it } from 'vitest'
import { hasMoved, whyNoValue, type TapePress } from '../tape.ts'

const press = (cm: number, over: Partial<TapePress> = {}): TapePress => ({ cm, around: true, sure: true, ...over })

it('takes a press around something', () => {
  expect(whyNoValue(press(84.2), null)).toBeNull()
})

it('takes no zeroing, no straight length and no number that is not a body', () => {
  expect(whyNoValue(press(0), null)).toBe('zero')
  expect(whyNoValue(press(0, { around: false, sure: false }), null)).toBe('zero')
  expect(whyNoValue(press(84.2, { around: false }), null)).toBe('straight')
  expect(whyNoValue(press(2.2), null)).toBe('range')
  expect(whyNoValue(press(251), null)).toBe('range')
})

it('takes nothing twice from the same place, and the first thing heard not by itself', () => {
  expect(whyNoValue(press(84.2), 84.2)).toBe('still')
  expect(whyNoValue(press(85.9), 84.2)).toBe('still')
  expect(whyNoValue(press(86.3), 84.2)).toBeNull()
  expect(whyNoValue(press(84.2, { sure: false }), null)).toBe('first')
  expect(hasMoved(84.2, 82)).toBe(true)
})
