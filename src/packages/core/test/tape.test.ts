import { expect, it } from 'vitest'
import { hasMoved, isZero, whyNoValue, zeroedOut, type TapePress } from '../tape.ts'

const press = (cm: number, over: Partial<TapePress> = {}): TapePress => ({ cm, around: true, sure: true, ...over })
const fresh = { taken: null, offset: false }

it('takes a press around something', () => {
  expect(whyNoValue(press(84.2), fresh)).toBeNull()
})

it('takes no zeroing, no straight length and no number that is not a body', () => {
  expect(whyNoValue(press(0), fresh)).toBe('zero')
  expect(whyNoValue(press(0, { around: false, sure: false }), fresh)).toBe('zero')
  // Around something the hook may be in it: a zero of 2.2 cm.
  expect(whyNoValue(press(2.2), fresh)).toBe('zero')
  expect(whyNoValue(press(84.2, { around: false }), fresh)).toBe('straight')
  expect(whyNoValue(press(4), fresh)).toBe('range')
  expect(whyNoValue(press(251), fresh)).toBe('range')
})

it('takes nothing twice from the same place, and the first thing heard not by itself', () => {
  const taken = { taken: 84.2, offset: false }
  expect(whyNoValue(press(84.2), taken)).toBe('still')
  expect(whyNoValue(press(85.9), taken)).toBe('still')
  expect(whyNoValue(press(86.3), taken)).toBeNull()
  expect(whyNoValue(press(84.2, { sure: false }), fresh)).toBe('first')
  expect(hasMoved(84.2, 82)).toBe(true)
})

it('knows a tape that was set to zero while pulled out, and takes nothing of it but a new zero', () => {
  // From 40 cm to nothing at once: nobody lets it in that fast and holds the button too.
  expect(zeroedOut(40, 100)).toBe(true)
  expect(zeroedOut(40, 2500)).toBe(false)
  expect(zeroedOut(3, 100)).toBe(false)
  expect(zeroedOut(null, 100)).toBe(false)
  expect(whyNoValue(press(44.2), { taken: null, offset: true })).toBe('offset')
  expect(whyNoValue(press(0), { taken: null, offset: true })).toBe('zero')
  expect(isZero(2.2)).toBe(true)
})
